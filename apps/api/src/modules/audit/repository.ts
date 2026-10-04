import { and, eq, inArray, like, or } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { auditLog } from '../../db/schema';

export interface AuditEntry {
  /** `domain.event`, e.g. `auth.login`, `account.deletion_requested`. */
  action: string;
  actorId?: string | null;
  entityType?: string;
  entityId?: string;
  ip?: string | null;
  metadata?: Record<string, unknown>;
}

export const auditRepository = {
  async record(db: DbExecutor, entry: AuditEntry): Promise<void> {
    await db.insert(auditLog).values({
      action: entry.action,
      actorId: entry.actorId ?? null,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      ip: entry.ip ?? null,
      metadata: entry.metadata ?? {},
    });
  },

  /**
   * Erases a user's own auth/account history (IPs are personal data) when the
   * account is purged. Moderation records are kept; their actor is nulled by FK.
   */
  async eraseAccountHistory(db: DbExecutor, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    await db
      .delete(auditLog)
      .where(
        and(
          or(like(auditLog.action, 'auth.%'), like(auditLog.action, 'account.%')),
          or(
            inArray(auditLog.actorId, userIds),
            and(eq(auditLog.entityType, 'user'), inArray(auditLog.entityId, userIds)),
          ),
        ),
      );
  },
};
