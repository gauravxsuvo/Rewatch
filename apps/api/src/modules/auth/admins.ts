import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { users } from '../../db/schema';
import { auditRepository } from '../audit/repository';

/**
 * Makes accounts whose **verified** address is on the operator's list (`ADMIN_EMAILS`)
 * admins, and tells which usernames changed. It only ever promotes: nobody is demoted by
 * leaving the list, and a banned account is never touched. Verification is what makes
 * this safe: only whoever can read the mailbox can have a verified account on it, so a
 * stranger who signs up with the address gets nothing.
 *
 * Runs when an address is verified (the owner of the list signing up, or changing their
 * email) and once when the API starts (for accounts verified before the list changed).
 * Roles are still granted by the operator, never over HTTP (ADR-041, ADR-051).
 */
export async function promoteConfiguredAdmins(
  executor: DbExecutor,
  emails: string[],
): Promise<string[]> {
  if (emails.length === 0) return [];
  const candidates = await executor
    .select({ id: users.id, username: users.username, role: users.role })
    .from(users)
    .where(
      and(
        inArray(users.email, emails),
        isNotNull(users.emailVerifiedAt),
        ne(users.role, 'admin'),
        ne(users.status, 'banned'),
      ),
    );
  for (const user of candidates) {
    await executor
      .update(users)
      .set({ role: 'admin', updatedAt: sql`now()` })
      .where(eq(users.id, user.id));
    await auditRepository.record(executor, {
      action: 'admin.role_changed',
      entityType: 'user',
      entityId: user.id,
      metadata: { from: user.role, to: 'admin', via: 'config' },
    });
  }
  return candidates.map((user) => user.username);
}
