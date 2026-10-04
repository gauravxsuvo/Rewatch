import type { Me } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { users } from '../../db/schema';
import { unauthenticated } from '../../lib/errors';
import { auditRepository } from '../audit/repository';
import { toMe } from '../auth/presenters';
import { authRepository } from '../auth/repository';
import type { AuthService } from '../auth/service';
import type { RequestContext, Viewer } from '../auth/types';
import type { ActivityService } from '../activity/service';
import type { ListsService } from '../lists/service';
import type { ModerationService } from '../moderation/service';
import type { DiscussionsService } from '../discussions/service';
import type { MoodsService } from '../moods/service';
import type { NotificationsService } from '../notifications/service';
import type { ProfilesService } from '../profiles/service';
import type { ReviewsService } from '../reviews/service';
import type { SocialService } from '../social/service';
import type { TrackingService } from '../tracking/service';

/** Days between a deletion request and permanent erasure; signing in cancels it. */
export const ACCOUNT_DELETION_GRACE_DAYS = 30;
const PURGE_BATCH_SIZE = 100;

export interface UsersServiceDeps {
  db: Database;
  auth: AuthService;
  profiles: ProfilesService;
  social: SocialService;
  tracking: TrackingService;
  reviews: ReviewsService;
  lists: ListsService;
  activity: ActivityService;
  notifications: NotificationsService;
  moderation: ModerationService;
  moods: MoodsService;
  discussions: DiscussionsService;
}

export function createUsersService({
  db,
  auth,
  profiles,
  social,
  tracking,
  reviews,
  lists,
  activity,
  notifications,
  moderation,
  moods,
  discussions,
}: UsersServiceDeps) {
  return {
    async getMe(viewer: Viewer): Promise<Me> {
      const user = await authRepository.findUserById(db, viewer.userId);
      if (!user) throw unauthenticated();
      return toMe(user, await profiles.identity(user.id));
    },

    /** Hides the account and signs out everywhere; signing in again reactivates it. */
    async deactivate(viewer: Viewer, password: string, ctx: RequestContext): Promise<void> {
      await auth.confirmPassword(viewer.userId, password, 'body.password');
      await db.transaction(async (tx) => {
        await authRepository.updateUser(tx, viewer.userId, { status: 'deactivated' });
        await authRepository.revokeUserSessions(tx, viewer.userId);
        await auditRepository.record(tx, {
          action: 'account.deactivated',
          actorId: viewer.userId,
          entityType: 'user',
          entityId: viewer.userId,
          ip: ctx.ip,
        });
      });
    },

    /**
     * Deactivates now and schedules permanent erasure after the grace period.
     * Returns when the purge becomes due.
     */
    async requestDeletion(
      viewer: Viewer,
      password: string,
      ctx: RequestContext,
    ): Promise<{ purgeAfter: Date }> {
      await auth.confirmPassword(viewer.userId, password, 'body.password');
      return db.transaction(async (tx) => {
        const user = await authRepository.updateUser(tx, viewer.userId, {
          status: 'deactivated',
          deletionRequestedAt: new Date(),
        });
        await authRepository.revokeUserSessions(tx, viewer.userId);
        await auditRepository.record(tx, {
          action: 'account.deletion_requested',
          actorId: viewer.userId,
          entityType: 'user',
          entityId: viewer.userId,
          ip: ctx.ip,
        });
        const requestedAt = user.deletionRequestedAt!;
        return {
          purgeAfter: new Date(requestedAt.getTime() + ACCOUNT_DELETION_GRACE_DAYS * 86_400_000),
        };
      });
    },

    /**
     * Permanently erases accounts whose grace period has passed (scheduled job).
     * Owned rows go with the user via ON DELETE CASCADE; the account's own
     * security history is erased too, leaving a single anonymous purge record.
     * Uploaded files are removed from storage after the transaction commits.
     */
    async purgeDueAccounts(): Promise<number> {
      let total = 0;
      for (;;) {
        const { purged, files } = await db.transaction(async (tx) => {
          const due = await tx.execute<{ id: string }>(sql`
            SELECT ${users.id} AS id FROM ${users}
            WHERE ${users.status} = 'deactivated'
              AND ${users.deletionRequestedAt} < now() - make_interval(days => ${ACCOUNT_DELETION_GRACE_DAYS})
            ORDER BY ${users.deletionRequestedAt}
            LIMIT ${PURGE_BATCH_SIZE}
            FOR UPDATE SKIP LOCKED
          `);
          const ids = due.rows.map((row) => row.id);
          if (ids.length === 0) return { purged: 0, files: [] };
          // Other users' counters lose these accounts' follows; their uploads
          // are deleted from storage once the erasure has committed.
          await social.releaseFollowCounts(ids, tx);
          // Likewise their ratings, completions and backlog entries leave works' aggregates.
          await tracking.releaseStats(ids, tx);
          // And their likes, saves, comments and reviews leave other people's counters.
          await reviews.releaseUsers(ids, tx);
          await lists.releaseUsers(ids, tx);
          await discussions.releaseUsers(ids, tx);
          await activity.releaseUsers(ids, tx);
          // And they leave the notifications other people were sent about them.
          await notifications.releaseUsers(ids, tx);
          // And the text copied into reports about them goes with them.
          await moderation.releaseUsers(ids, tx);
          // And their mood tags leave the works they tagged.
          await moods.releaseUsers(ids, tx);
          const files = await profiles.uploadKeysOf(ids);
          await tx.execute(
            sql`DELETE FROM ${users} WHERE ${users.id} = ANY(${sql.param(ids)}::uuid[])`,
          );
          await auditRepository.eraseAccountHistory(tx, ids);
          for (const id of ids) {
            await auditRepository.record(tx, {
              action: 'account.purged',
              entityType: 'user',
              entityId: id,
            });
          }
          return { purged: ids.length, files };
        });
        await profiles.deleteFiles(files);
        total += purged;
        if (purged < PURGE_BATCH_SIZE) return total;
      }
    },
  };
}

export type UsersService = ReturnType<typeof createUsersService>;
