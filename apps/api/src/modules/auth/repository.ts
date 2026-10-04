import type { AuthTokenPurpose } from '@rewatch/contracts';
import { and, desc, eq, gt, inArray, isNull, lt, ne, notInArray, or, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import {
  authTokens,
  passwordCredentials,
  sessions,
  users,
  type AuthTokenRow,
  type SessionRow,
  type UserRow,
} from '../../db/schema';

/** Live = not revoked, before absolute expiry, used within the idle window. */
const liveSession = (idleTtlMs: number) =>
  and(
    isNull(sessions.revokedAt),
    gt(sessions.expiresAt, sql`now()`),
    gt(sessions.lastUsedAt, sql`now() - make_interval(secs => ${idleTtlMs / 1000})`),
  );

export const authRepository = {
  // ── users & credentials ───────────────────────────────────────────────────

  async findUserById(db: DbExecutor, id: string): Promise<UserRow | undefined> {
    const [row] = await db.select().from(users).where(eq(users.id, id));
    return row;
  },

  async findUserByUsername(db: DbExecutor, username: string): Promise<UserRow | undefined> {
    const [row] = await db.select().from(users).where(eq(users.username, username));
    return row;
  },

  async findUserByEmail(db: DbExecutor, email: string): Promise<UserRow | undefined> {
    // citext column: comparison is case-insensitive.
    const [row] = await db.select().from(users).where(eq(users.email, email));
    return row;
  },

  async findLoginCandidate(
    db: DbExecutor,
    identifier: string,
  ): Promise<{ user: UserRow; passwordHash: string } | undefined> {
    const condition = identifier.includes('@')
      ? eq(users.email, identifier)
      : eq(users.username, identifier.toLowerCase());
    const [row] = await db
      .select({ user: users, passwordHash: passwordCredentials.passwordHash })
      .from(users)
      .innerJoin(passwordCredentials, eq(passwordCredentials.userId, users.id))
      .where(condition);
    return row;
  },

  async getPasswordHash(db: DbExecutor, userId: string): Promise<string | undefined> {
    const [row] = await db
      .select({ hash: passwordCredentials.passwordHash })
      .from(passwordCredentials)
      .where(eq(passwordCredentials.userId, userId));
    return row?.hash;
  },

  async insertUser(
    db: DbExecutor,
    values: { username: string; email: string; termsVersion: string },
  ): Promise<UserRow> {
    const [row] = await db
      .insert(users)
      .values({ ...values, termsAcceptedAt: sql`now()` })
      .returning();
    return row!;
  },

  async setPasswordHash(db: DbExecutor, userId: string, passwordHash: string): Promise<void> {
    await db
      .insert(passwordCredentials)
      .values({ userId, passwordHash })
      .onConflictDoUpdate({ target: passwordCredentials.userId, set: { passwordHash } });
  },

  async updateUser(
    db: DbExecutor,
    id: string,
    values: Partial<Pick<UserRow, 'email' | 'emailVerifiedAt' | 'status' | 'deletionRequestedAt'>>,
  ): Promise<UserRow> {
    const [row] = await db.update(users).set(values).where(eq(users.id, id)).returning();
    return row!;
  },

  /** Ends a deactivation (and any pending deletion); an unexpired suspension resumes. */
  async reactivateUser(db: DbExecutor, id: string): Promise<UserRow> {
    const suspensionActive = sql`${users.suspendedUntil} > now()`;
    const [row] = await db
      .update(users)
      .set({
        status: sql`CASE WHEN ${suspensionActive} THEN 'suspended' ELSE 'active' END`,
        suspendedUntil: sql`CASE WHEN ${suspensionActive} THEN ${users.suspendedUntil} END`,
        deletionRequestedAt: null,
      })
      .where(and(eq(users.id, id), eq(users.status, 'deactivated')))
      .returning();
    return row!;
  },

  async markEmailVerified(db: DbExecutor, userId: string, email: string): Promise<boolean> {
    const rows = await db
      .update(users)
      .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(and(eq(users.id, userId), eq(users.email, email)))
      .returning({ id: users.id });
    return rows.length > 0;
  },

  async touchUserActivity(db: DbExecutor, userId: string): Promise<void> {
    await db
      .update(users)
      .set({ lastActiveAt: sql`now()` })
      .where(
        and(
          eq(users.id, userId),
          or(isNull(users.lastActiveAt), lt(users.lastActiveAt, sql`now() - interval '1 hour'`)),
        ),
      );
  },

  // ── sessions ──────────────────────────────────────────────────────────────

  /** Expiry is computed by the database clock, like every other session timestamp. */
  async insertSession(
    db: DbExecutor,
    values: Pick<SessionRow, 'userId' | 'tokenHash' | 'client' | 'ip' | 'userAgent'> & {
      ttlMs: number;
    },
  ): Promise<SessionRow> {
    const { ttlMs, ...rest } = values;
    const [row] = await db
      .insert(sessions)
      .values({ ...rest, expiresAt: sql`now() + make_interval(secs => ${ttlMs / 1000})` })
      .returning();
    return row!;
  },

  async findLiveSessionByTokenHash(
    db: DbExecutor,
    tokenHash: Buffer,
    idleTtlMs: number,
  ): Promise<{ session: SessionRow; user: UserRow } | undefined> {
    const [row] = await db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, tokenHash), liveSession(idleTtlMs)));
    return row;
  },

  /** Slides the idle window; written at most every few minutes per session. */
  async touchSession(db: DbExecutor, sessionId: string): Promise<void> {
    await db
      .update(sessions)
      .set({ lastUsedAt: sql`now()` })
      .where(
        and(eq(sessions.id, sessionId), lt(sessions.lastUsedAt, sql`now() - interval '5 minutes'`)),
      );
  },

  async listLiveSessions(db: DbExecutor, userId: string, idleTtlMs: number) {
    return db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), liveSession(idleTtlMs)))
      .orderBy(desc(sessions.lastUsedAt), desc(sessions.id));
  },

  async revokeSession(db: DbExecutor, userId: string, sessionId: string): Promise<boolean> {
    const rows = await db
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      .where(
        and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)),
      )
      .returning({ id: sessions.id });
    return rows.length > 0;
  },

  /** Revokes every session of a user, optionally sparing one. Returns how many were revoked. */
  async revokeUserSessions(
    db: DbExecutor,
    userId: string,
    exceptSessionId?: string,
  ): Promise<number> {
    const rows = await db
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
          exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined,
        ),
      )
      .returning({ id: sessions.id });
    return rows.length;
  },

  /** Keeps at most `max` live sessions per user by revoking the least recently used. */
  async enforceSessionCap(db: DbExecutor, userId: string, max: number): Promise<void> {
    const keep = db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .orderBy(desc(sessions.lastUsedAt), desc(sessions.id))
      .limit(max);
    await db
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      .where(
        and(eq(sessions.userId, userId), isNull(sessions.revokedAt), notInArray(sessions.id, keep)),
      );
  },

  async deleteDeadSessions(db: DbExecutor, idleTtlMs: number): Promise<number> {
    const result = await db
      .delete(sessions)
      .where(
        or(
          lt(sessions.expiresAt, sql`now()`),
          lt(sessions.revokedAt, sql`now() - interval '7 days'`),
          lt(sessions.lastUsedAt, sql`now() - make_interval(secs => ${idleTtlMs / 1000})`),
        ),
      );
    return result.rowCount ?? 0;
  },

  // ── emailed tokens ────────────────────────────────────────────────────────

  async insertToken(
    db: DbExecutor,
    values: Pick<AuthTokenRow, 'userId' | 'purpose' | 'tokenHash' | 'email'> & { ttlMs: number },
  ): Promise<void> {
    const { ttlMs, ...rest } = values;
    await db
      .insert(authTokens)
      .values({ ...rest, expiresAt: sql`now() + make_interval(secs => ${ttlMs / 1000})` });
  },

  /** Invalidates outstanding tokens of the given purposes (all purposes when omitted). */
  async deleteOpenTokens(
    db: DbExecutor,
    userId: string,
    purposes?: AuthTokenPurpose[],
  ): Promise<void> {
    await db
      .delete(authTokens)
      .where(
        and(
          eq(authTokens.userId, userId),
          isNull(authTokens.consumedAt),
          purposes ? inArray(authTokens.purpose, purposes) : undefined,
        ),
      );
  },

  /** True if a token for this purpose was issued within `seconds` (anti email-bombing). */
  async hasRecentToken(
    db: DbExecutor,
    userId: string,
    purpose: AuthTokenPurpose,
    seconds: number,
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: authTokens.id })
      .from(authTokens)
      .where(
        and(
          eq(authTokens.userId, userId),
          eq(authTokens.purpose, purpose),
          gt(authTokens.createdAt, sql`now() - make_interval(secs => ${seconds})`),
        ),
      )
      .limit(1);
    return row !== undefined;
  },

  async findOpenToken(
    db: DbExecutor,
    tokenHash: Buffer,
    purpose: AuthTokenPurpose,
  ): Promise<AuthTokenRow | undefined> {
    const [row] = await db
      .select()
      .from(authTokens)
      .where(
        and(
          eq(authTokens.tokenHash, tokenHash),
          eq(authTokens.purpose, purpose),
          isNull(authTokens.consumedAt),
          gt(authTokens.expiresAt, sql`now()`),
        ),
      );
    return row;
  },

  /** Atomically marks a token used. Returns the token only if this call consumed it. */
  async consumeToken(
    db: DbExecutor,
    tokenHash: Buffer,
    purpose: AuthTokenPurpose,
  ): Promise<AuthTokenRow | undefined> {
    const [row] = await db
      .update(authTokens)
      .set({ consumedAt: sql`now()` })
      .where(
        and(
          eq(authTokens.tokenHash, tokenHash),
          eq(authTokens.purpose, purpose),
          isNull(authTokens.consumedAt),
          gt(authTokens.expiresAt, sql`now()`),
        ),
      )
      .returning();
    return row;
  },

  async deleteDeadTokens(db: DbExecutor): Promise<number> {
    const result = await db
      .delete(authTokens)
      .where(
        or(
          lt(authTokens.expiresAt, sql`now() - interval '1 day'`),
          lt(authTokens.consumedAt, sql`now() - interval '1 day'`),
        ),
      );
    return result.rowCount ?? 0;
  },
};
