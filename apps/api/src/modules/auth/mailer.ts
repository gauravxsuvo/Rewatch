import type { AuthTokenPurpose } from '@rewatch/contracts';
import type { AppConfig } from '../../config/env';
import type { Database } from '../../db/client';
import type { AuthMailJob } from '../../jobs/types';
import { generateToken, hashToken } from '../../lib/crypto';
import type { EmailSender } from '../../lib/email/sender';
import { createEmailTemplates, maskEmail } from '../../lib/email/templates';
import { auditRepository } from '../audit/repository';
import { authRepository as repo } from './repository';
import { EMAIL_RESEND_COOLDOWN_SECONDS, TOKEN_TTL_MS } from './service';

export interface AuthMailerDeps {
  db: Database;
  config: AppConfig;
  email: EmailSender;
}

/**
 * Delivers auth emails (`auth.mail` jobs). Link tokens are minted here, at send
 * time, so a plaintext token only ever exists in the email itself — never in
 * the job queue or the database.
 */
export function createAuthMailer({ db, config, email }: AuthMailerDeps) {
  const emailTemplates = createEmailTemplates({ siteUrl: config.publicWebUrl });
  const link = (path: string, token: string) =>
    `${config.publicWebUrl}${path}?token=${encodeURIComponent(token)}`;

  async function issueToken(userId: string, purpose: AuthTokenPurpose, address: string) {
    const token = generateToken();
    await db.transaction(async (tx) => {
      // One live link per purpose: a newer email supersedes older ones.
      await repo.deleteOpenTokens(tx, userId, [purpose]);
      await repo.insertToken(tx, {
        userId,
        purpose,
        tokenHash: hashToken(token),
        email: address,
        ttlMs: TOKEN_TTL_MS[purpose],
      });
    });
    return token;
  }

  return {
    async deliver(job: AuthMailJob): Promise<void> {
      const user =
        job.kind === 'password_reset_request'
          ? await repo.findUserByEmail(db, job.email)
          : await repo.findUserById(db, job.userId);
      // Unknown address, or the account was purged or banned since the job was queued.
      if (!user || user.status === 'banned') return;

      switch (job.kind) {
        case 'verify_email': {
          if (user.emailVerifiedAt) return;
          const token = await issueToken(user.id, 'verify_email', user.email);
          await email.send({
            to: user.email,
            ...emailTemplates.verifyEmail(
              user.username,
              link('/verify-email', token),
              TOKEN_TTL_MS.verify_email,
            ),
          });
          return;
        }
        case 'password_reset_request': {
          // Anti email-bombing: at most one reset email per cooldown window.
          if (
            await repo.hasRecentToken(db, user.id, 'reset_password', EMAIL_RESEND_COOLDOWN_SECONDS)
          ) {
            return;
          }
          await auditRepository.record(db, {
            action: 'auth.password_reset_requested',
            entityType: 'user',
            entityId: user.id,
            ip: job.ip,
          });
          const token = await issueToken(user.id, 'reset_password', user.email);
          await email.send({
            to: user.email,
            ...emailTemplates.resetPassword(
              user.username,
              link('/reset-password', token),
              TOKEN_TTL_MS.reset_password,
            ),
          });
          return;
        }
        case 'change_email': {
          const token = await issueToken(user.id, 'change_email', job.newEmail);
          await email.send({
            to: job.newEmail,
            ...emailTemplates.changeEmail(
              user.username,
              link('/confirm-email', token),
              TOKEN_TTL_MS.change_email,
            ),
          });
          return;
        }
        case 'password_changed':
          await email.send({
            to: user.email,
            ...emailTemplates.passwordChanged(
              user.username,
              `${config.publicWebUrl}/forgot-password`,
            ),
          });
          return;
        case 'email_changed':
          await email.send({
            to: job.previousEmail,
            ...emailTemplates.emailChanged(user.username, maskEmail(user.email)),
          });
          return;
      }
    },
  };
}

export type AuthMailer = ReturnType<typeof createAuthMailer>;
