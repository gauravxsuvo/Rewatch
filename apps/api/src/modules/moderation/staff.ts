import { USER_ROLES, type UserRole } from '@rewatch/contracts';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { users } from '../../db/schema';
import { auditRepository } from '../audit/repository';

/**
 * Makes someone a moderator or an admin, or an ordinary person again. There is
 * no API for this on purpose (nobody can promote themselves or anyone else over
 * HTTP): it runs from the command line (`npm run admin:role`) and leaves an audit
 * entry. The role is read from the database on every request, so it applies at once.
 */
export async function setRole(
  db: Database,
  username: string,
  role: string,
): Promise<{ username: string; from: UserRole; to: UserRole }> {
  if (!(USER_ROLES as readonly string[]).includes(role)) {
    throw new Error(`Unknown role "${role}". Use one of: ${USER_ROLES.join(', ')}.`);
  }
  const to = role as UserRole;
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id, username: users.username, role: users.role })
      .from(users)
      .where(eq(users.username, username.trim().replace(/^@/, '').toLowerCase()))
      .for('update');
    if (!user) throw new Error(`No account named "${username}".`);
    if (user.role !== to) {
      await tx
        .update(users)
        .set({ role: to, updatedAt: sql`now()` })
        .where(eq(users.id, user.id));
      await auditRepository.record(tx, {
        action: 'admin.role_changed',
        entityType: 'user',
        entityId: user.id,
        metadata: { from: user.role, to, via: 'cli' },
      });
    }
    return { username: user.username, from: user.role, to };
  });
}
