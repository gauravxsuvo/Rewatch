import {
  AuthErrorCode,
  type AuthTokenPurpose,
  type ClientKind,
  type LoginNotice,
  type Me,
  type Session,
  TERMS_VERSION,
} from '@rewatch/contracts';
import type { AppConfig } from '../../config/env';
import type { Database, DbExecutor } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { UserRow } from '../../db/schema';
import { JobName, type JobQueue } from '../../jobs/types';
import {
  burnPasswordCheck,
  generateToken,
  hashPassword,
  hashToken,
  passwordNeedsRehash,
  verifyPassword,
} from '../../lib/crypto';
import {
  AppError,
  conflict,
  fieldConflict,
  invalidField,
  notFound,
  rateLimited,
  unauthenticated,
} from '../../lib/errors';
import { auditRepository, type AuditEntry } from '../audit/repository';
import { promoteConfiguredAdmins } from './admins';
import { isReservedUsername, passwordWeakness } from './policy';
import { effectiveStatus, toMe, toSession, type ProfileIdentity } from './presenters';
import { authRepository as repo } from './repository';
import { AuthThrottle, loginThrottleKeys, reauthThrottleKeys } from './throttle';
import type { IssuedSession, RequestContext, Viewer } from './types';

const HOUR_MS = 3_600_000;

/** Lifetime of emailed single-use links. */
export const TOKEN_TTL_MS: Record<AuthTokenPurpose, number> = {
  verify_email: 48 * HOUR_MS,
  reset_password: 1 * HOUR_MS,
  change_email: 24 * HOUR_MS,
};

/** Older sessions beyond this are revoked on login (bounds per-user session rows). */
export const MAX_ACTIVE_SESSIONS = 50;
/** Minimum gap between two emails of the same kind to one account (anti email-bombing). */
export const EMAIL_RESEND_COOLDOWN_SECONDS = 60;

const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SESSION_TOUCH_INTERVAL_MS = 5 * 60_000;
const ACTIVITY_TOUCH_INTERVAL_MS = HOUR_MS;

export interface AuthServiceDeps {
  db: Database;
  config: AppConfig;
  jobs: JobQueue;
  /** Profile identity for `Me` (provided by the profiles module). */
  identity?: (userId: string) => Promise<ProfileIdentity>;
}

export interface AuthResult {
  user: Me;
  session: IssuedSession;
  notice?: LoginNotice;
}

const invalidCredentials = () =>
  new AppError(401, AuthErrorCode.InvalidCredentials, 'Incorrect username, email or password');

const invalidToken = () =>
  new AppError(
    400,
    AuthErrorCode.InvalidToken,
    'This link is invalid or has expired. Request a new one.',
  );

const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function createAuthService({ db, config, jobs, identity }: AuthServiceDeps) {
  const throttle = new AuthThrottle(db);
  const { idleTtlMs, absoluteTtlMs } = config.session;

  const audit = (executor: DbExecutor, entry: AuditEntry) =>
    auditRepository.record(executor, entry);

  /** The operator-configured admin addresses among these (usually none). */
  const adminEmailsAmong = (...emails: string[]) =>
    emails.filter((email) => config.adminEmails.includes(email.toLowerCase()));

  function assertStrongPassword(
    password: string,
    user: { username: string; email: string },
    path: string,
  ) {
    const weakness = passwordWeakness(password, user);
    if (weakness) throw invalidField(path, weakness);
  }

  async function issueSession(
    tx: DbExecutor,
    userId: string,
    client: ClientKind,
    ctx: RequestContext,
  ): Promise<IssuedSession> {
    const token = generateToken();
    const session = await repo.insertSession(tx, {
      userId,
      tokenHash: hashToken(token),
      client,
      ttlMs: absoluteTtlMs,
      ip: ctx.ip,
      userAgent: ctx.userAgent?.slice(0, 512) ?? null,
    });
    await repo.enforceSessionCap(tx, userId, MAX_ACTIVE_SESSIONS);
    return { id: session.id, token, expiresAt: session.expiresAt };
  }

  async function loadUser(userId: string): Promise<UserRow> {
    const user = await repo.findUserById(db, userId);
    if (!user) throw unauthenticated();
    return user;
  }

  const service = {
    async signup(
      input: {
        username: string;
        email: string;
        password: string;
        acceptTerms: true;
        client: ClientKind;
      },
      ctx: RequestContext,
    ): Promise<AuthResult> {
      if (isReservedUsername(input.username)) {
        throw invalidField('body.username', "This username isn't available");
      }
      assertStrongPassword(input.password, input, 'body.password');

      // Fast, friendly checks; the unique indexes below remain the real guarantee.
      if (await repo.findUserByUsername(db, input.username)) {
        throw fieldConflict(AuthErrorCode.UsernameTaken, 'body.username', 'That username is taken');
      }
      if (await repo.findUserByEmail(db, input.email)) {
        throw fieldConflict(
          AuthErrorCode.EmailTaken,
          'body.email',
          'An account already uses this email',
        );
      }

      const passwordHash = await hashPassword(input.password);
      try {
        return await db.transaction(async (tx) => {
          const user = await repo.insertUser(tx, {
            username: input.username,
            email: input.email,
            termsVersion: TERMS_VERSION,
          });
          await repo.setPasswordHash(tx, user.id, passwordHash);
          const session = await issueSession(tx, user.id, input.client, ctx);
          await audit(tx, {
            action: 'auth.signup',
            actorId: user.id,
            entityType: 'user',
            entityId: user.id,
            ip: ctx.ip,
          });
          await jobs.send(JobName.AuthMail, { kind: 'verify_email', userId: user.id }, { tx });
          return { user: toMe(user), session };
        });
      } catch (error) {
        if (isUniqueViolation(error, 'users_username_key')) {
          throw fieldConflict(
            AuthErrorCode.UsernameTaken,
            'body.username',
            'That username is taken',
          );
        }
        if (isUniqueViolation(error, 'users_email_key')) {
          throw fieldConflict(
            AuthErrorCode.EmailTaken,
            'body.email',
            'An account already uses this email',
          );
        }
        throw error;
      }
    },

    async login(
      input: { identifier: string; password: string; client: ClientKind },
      ctx: RequestContext,
    ): Promise<AuthResult> {
      const identifier = input.identifier.trim();
      const keys = loginThrottleKeys(identifier, ctx.ip);
      const retryAfter = await throttle.retryAfterSeconds(keys);
      if (retryAfter) {
        throw rateLimited(retryAfter, 'Too many failed sign-in attempts. Try again later.');
      }

      const candidate = await repo.findLoginCandidate(db, identifier);
      const valid = candidate
        ? await verifyPassword(candidate.passwordHash, input.password)
        : await burnPasswordCheck(input.password);
      if (!candidate || !valid) {
        await throttle.recordFailure(keys);
        throw invalidCredentials();
      }
      await throttle.clear(keys.slice(0, 1));

      const { user } = candidate;
      if (user.status === 'banned') {
        throw new AppError(403, AuthErrorCode.AccountBanned, 'This account has been banned');
      }

      const upgradedHash = passwordNeedsRehash(candidate.passwordHash)
        ? await hashPassword(input.password)
        : undefined;

      return db.transaction(async (tx) => {
        let current = user;
        let notice: LoginNotice | undefined;
        if (user.status === 'deactivated') {
          notice = user.deletionRequestedAt ? 'deletion_cancelled' : 'reactivated';
          current = await repo.reactivateUser(tx, user.id);
          await audit(tx, {
            action:
              notice === 'deletion_cancelled'
                ? 'account.deletion_cancelled'
                : 'account.reactivated',
            actorId: user.id,
            entityType: 'user',
            entityId: user.id,
            ip: ctx.ip,
          });
        }
        if (upgradedHash) await repo.setPasswordHash(tx, user.id, upgradedHash);
        const session = await issueSession(tx, user.id, input.client, ctx);
        await audit(tx, {
          action: 'auth.login',
          actorId: user.id,
          entityType: 'user',
          entityId: user.id,
          ip: ctx.ip,
          metadata: { client: input.client },
        });
        const profile = identity ? await identity(user.id) : undefined;
        return { user: toMe(current, profile), session, ...(notice ? { notice } : {}) };
      });
    },

    /** Resolves a presented session token. Returns null for anything not currently valid. */
    async resolveSession(token: string): Promise<Omit<Viewer, 'via'> | null> {
      if (!SESSION_TOKEN_PATTERN.test(token)) return null;
      const found = await repo.findLiveSessionByTokenHash(db, hashToken(token), idleTtlMs);
      if (!found) return null;
      const { session, user } = found;
      const status = effectiveStatus(user);
      if (status === 'banned' || status === 'deactivated') return null;

      const now = Date.now();
      if (now - session.lastUsedAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
        await repo.touchSession(db, session.id);
      }
      if (!user.lastActiveAt || now - user.lastActiveAt.getTime() > ACTIVITY_TOUCH_INTERVAL_MS) {
        await repo.touchUserActivity(db, user.id);
      }
      return {
        userId: user.id,
        username: user.username,
        role: user.role,
        status,
        emailVerified: user.emailVerifiedAt !== null,
        sessionId: session.id,
      };
    },

    async logout(viewer: Viewer, ctx: RequestContext): Promise<void> {
      await db.transaction(async (tx) => {
        await repo.revokeSession(tx, viewer.userId, viewer.sessionId);
        await audit(tx, {
          action: 'auth.logout',
          actorId: viewer.userId,
          entityType: 'user',
          entityId: viewer.userId,
          ip: ctx.ip,
        });
      });
    },

    async listSessions(viewer: Viewer): Promise<Session[]> {
      const rows = await repo.listLiveSessions(db, viewer.userId, idleTtlMs);
      return rows.map((row) => toSession(row, viewer.sessionId));
    },

    /** Returns whether the revoked session was the caller's own. */
    async revokeSession(
      viewer: Viewer,
      sessionId: string,
      ctx: RequestContext,
    ): Promise<{ wasCurrent: boolean }> {
      await db.transaction(async (tx) => {
        const revoked = await repo.revokeSession(tx, viewer.userId, sessionId);
        // Someone else's session (or an unknown id) is indistinguishable from a missing one.
        if (!revoked) throw notFound('Session not found');
        await audit(tx, {
          action: 'auth.session_revoked',
          actorId: viewer.userId,
          entityType: 'user',
          entityId: viewer.userId,
          ip: ctx.ip,
          metadata: { sessionId },
        });
      });
      return { wasCurrent: sessionId === viewer.sessionId };
    },

    async revokeAllSessions(
      viewer: Viewer,
      includeCurrent: boolean,
      ctx: RequestContext,
    ): Promise<{ revoked: number }> {
      return db.transaction(async (tx) => {
        const revoked = await repo.revokeUserSessions(
          tx,
          viewer.userId,
          includeCurrent ? undefined : viewer.sessionId,
        );
        await audit(tx, {
          action: 'auth.sessions_revoked',
          actorId: viewer.userId,
          entityType: 'user',
          entityId: viewer.userId,
          ip: ctx.ip,
          metadata: { revoked, includeCurrent },
        });
        return { revoked };
      });
    },

    /**
     * Confirms the account password for a sensitive change. Throttled per account
     * so a hijacked session cannot be used to brute-force the password.
     */
    async confirmPassword(userId: string, password: string, fieldPath: string): Promise<void> {
      const keys = reauthThrottleKeys(userId);
      const retryAfter = await throttle.retryAfterSeconds(keys);
      if (retryAfter) {
        throw rateLimited(retryAfter, 'Too many incorrect password attempts. Try again later.');
      }
      const passwordHash = await repo.getPasswordHash(db, userId);
      const valid = passwordHash
        ? await verifyPassword(passwordHash, password)
        : await burnPasswordCheck(password);
      if (!valid) {
        await throttle.recordFailure(keys);
        throw new AppError(403, AuthErrorCode.InvalidCredentials, 'Incorrect password', {
          fields: [{ path: fieldPath, message: 'Incorrect password' }],
        });
      }
      await throttle.clear(keys);
    },

    async changePassword(
      viewer: Viewer,
      input: { currentPassword: string; newPassword: string },
      ctx: RequestContext,
    ): Promise<void> {
      await service.confirmPassword(viewer.userId, input.currentPassword, 'body.currentPassword');
      const user = await loadUser(viewer.userId);
      assertStrongPassword(input.newPassword, user, 'body.newPassword');
      const passwordHash = await hashPassword(input.newPassword);
      await db.transaction(async (tx) => {
        await repo.setPasswordHash(tx, user.id, passwordHash);
        await repo.revokeUserSessions(tx, user.id, viewer.sessionId);
        await repo.deleteOpenTokens(tx, user.id, ['reset_password']);
        await audit(tx, {
          action: 'auth.password_changed',
          actorId: user.id,
          entityType: 'user',
          entityId: user.id,
          ip: ctx.ip,
        });
        await jobs.send(JobName.AuthMail, { kind: 'password_changed', userId: user.id }, { tx });
      });
    },

    async verifyEmail(token: string): Promise<void> {
      await db.transaction(async (tx) => {
        const row = await repo.consumeToken(tx, hashToken(token), 'verify_email');
        if (!row) throw invalidToken();
        // Bound to the address it was sent to: useless once the email has changed.
        if (!(await repo.markEmailVerified(tx, row.userId, row.email))) throw invalidToken();
        await audit(tx, {
          action: 'auth.email_verified',
          actorId: row.userId,
          entityType: 'user',
          entityId: row.userId,
        });
        await promoteConfiguredAdmins(tx, adminEmailsAmong(row.email));
      });
    },

    async resendVerification(viewer: Viewer): Promise<void> {
      const user = await loadUser(viewer.userId);
      if (user.emailVerifiedAt) {
        throw conflict(AuthErrorCode.AlreadyVerified, 'Your email is already verified');
      }
      if (await repo.hasRecentToken(db, user.id, 'verify_email', EMAIL_RESEND_COOLDOWN_SECONDS)) {
        throw rateLimited(EMAIL_RESEND_COOLDOWN_SECONDS, 'We just sent one — check your inbox.');
      }
      await jobs.send(JobName.AuthMail, { kind: 'verify_email', userId: user.id });
    },

    /** Always succeeds from the caller's point of view (no account enumeration). */
    /**
     * Does the same constant work for every address — the account lookup,
     * cooldown and audit happen in the mail job — so neither the response nor
     * its timing reveals whether an account exists.
     */
    async forgotPassword(email: string, ctx: RequestContext): Promise<void> {
      await jobs.send(JobName.AuthMail, { kind: 'password_reset_request', email, ip: ctx.ip });
    },

    async resetPassword(token: string, password: string, ctx: RequestContext): Promise<void> {
      const tokenHash = hashToken(token);
      const open = await repo.findOpenToken(db, tokenHash, 'reset_password');
      if (!open) throw invalidToken();
      const user = await repo.findUserById(db, open.userId);
      if (!user || user.status === 'banned' || !sameEmail(user.email, open.email)) {
        throw invalidToken();
      }
      assertStrongPassword(password, user, 'body.password');
      const passwordHash = await hashPassword(password);

      await db.transaction(async (tx) => {
        // Consumption is the atomic gate: a concurrent reset with the same token loses here.
        if (!(await repo.consumeToken(tx, tokenHash, 'reset_password'))) throw invalidToken();
        await repo.setPasswordHash(tx, user.id, passwordHash);
        await repo.revokeUserSessions(tx, user.id);
        // Receiving the link proves control of the inbox.
        await repo.markEmailVerified(tx, user.id, open.email);
        await repo.deleteOpenTokens(tx, user.id, ['reset_password']);
        await audit(tx, {
          action: 'auth.password_reset',
          actorId: user.id,
          entityType: 'user',
          entityId: user.id,
          ip: ctx.ip,
        });
      });
    },

    async requestEmailChange(
      viewer: Viewer,
      input: { newEmail: string; password: string },
      ctx: RequestContext,
    ): Promise<void> {
      await service.confirmPassword(viewer.userId, input.password, 'body.password');
      const user = await loadUser(viewer.userId);
      if (sameEmail(user.email, input.newEmail)) {
        throw invalidField('body.newEmail', 'This is already your email address');
      }
      if (await repo.findUserByEmail(db, input.newEmail)) {
        throw fieldConflict(
          AuthErrorCode.EmailTaken,
          'body.newEmail',
          'An account already uses this email',
        );
      }
      await db.transaction(async (tx) => {
        await audit(tx, {
          action: 'auth.email_change_requested',
          actorId: user.id,
          entityType: 'user',
          entityId: user.id,
          ip: ctx.ip,
        });
        await jobs.send(
          JobName.AuthMail,
          { kind: 'change_email', userId: user.id, newEmail: input.newEmail },
          { tx },
        );
      });
    },

    async confirmEmailChange(token: string): Promise<void> {
      try {
        await db.transaction(async (tx) => {
          const row = await repo.consumeToken(tx, hashToken(token), 'change_email');
          if (!row) throw invalidToken();
          const user = await repo.findUserById(tx, row.userId);
          if (!user || user.status === 'banned') throw invalidToken();
          const previousEmail = user.email;
          await repo.updateUser(tx, user.id, { email: row.email, emailVerifiedAt: new Date() });
          await promoteConfiguredAdmins(tx, adminEmailsAmong(row.email));
          // Links sent to the old address must stop working.
          await repo.deleteOpenTokens(tx, user.id);
          await audit(tx, {
            action: 'auth.email_changed',
            actorId: user.id,
            entityType: 'user',
            entityId: user.id,
          });
          await jobs.send(
            JobName.AuthMail,
            { kind: 'email_changed', userId: user.id, previousEmail },
            { tx },
          );
        });
      } catch (error) {
        if (isUniqueViolation(error, 'users_email_key')) {
          throw conflict(AuthErrorCode.EmailTaken, 'Another account now uses this email');
        }
        throw error;
      }
    },

    /** Removes dead sessions, used/expired tokens and stale throttle rows (scheduled job). */
    async cleanupExpired(): Promise<{ sessions: number; tokens: number; throttle: number }> {
      return {
        sessions: await repo.deleteDeadSessions(db, idleTtlMs),
        tokens: await repo.deleteDeadTokens(db),
        throttle: await throttle.purgeStale(),
      };
    },
  };

  return service;
}

export type AuthService = ReturnType<typeof createAuthService>;
