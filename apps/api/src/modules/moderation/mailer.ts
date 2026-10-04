import type { AppConfig } from '../../config/env';
import type { Database } from '../../db/client';
import type { EmailSender } from '../../lib/email/sender';
import { createEmailTemplates } from '../../lib/email/templates';
import { authRepository } from '../auth/repository';
import { moderationRepository as repo } from './repository';

export interface ModerationMailerDeps {
  db: Database;
  config: AppConfig;
  email: EmailSender;
}

const MAILED = new Set(['warn', 'suspend', 'unsuspend', 'ban', 'unban']);

/**
 * Delivers the email about a decision on someone's account (`moderation.mail`
 * jobs). A banned person cannot read a notification, so this is how they learn
 * why. The job carries the decision's id only: what is said is read from it.
 */
export function createModerationMailer({ db, config, email }: ModerationMailerDeps) {
  const templates = createEmailTemplates({ siteUrl: config.publicWebUrl });

  return {
    async deliver(job: { actionId: string }): Promise<void> {
      const [action] = await repo.actionsByIds(db, [job.actionId]);
      if (!action?.target_user_id || !MAILED.has(action.action)) return;
      // The account may be gone since the job was queued.
      const user = await authRepository.findUserById(db, action.target_user_id);
      if (!user) return;
      await email.send({
        to: user.email,
        ...templates.accountNotice(user.username, {
          action: action.action as 'warn' | 'suspend' | 'unsuspend' | 'ban' | 'unban',
          message: action.message,
          until: action.expires_at ? new Date(action.expires_at) : null,
        }),
      });
    },
  };
}

export type ModerationMailer = ReturnType<typeof createModerationMailer>;
