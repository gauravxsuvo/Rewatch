import {
  SocialErrorCode,
  type FollowRequestPage,
  type FollowResult,
  type Page,
  type Relationship,
  type Settings,
  type UserSummary,
} from '@rewatch/contracts';
import { eq, sql } from 'drizzle-orm';
import type { Database, DbExecutor } from '../../db/client';
import { userSettings } from '../../db/schema';
import { decodeCursor, toPage } from '../../lib/cursor';
import { AppError, badRequest, notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { fileUrl } from '../../lib/storage';
import { activityRepository } from '../activity/repository';
import type { Viewer } from '../auth/types';
import { notificationRepository } from '../notifications/repository';
import { socialRepository as repo, type UserSummaryRow } from './repository';
import { canView, effectiveVisibility, resolveAccess, type Access } from './visibility';

export const DEFAULT_SETTINGS: Settings = {
  profileVisibility: 'public',
  favouritesVisibility: 'public',
  activityVisibility: 'public',
  diaryVisibility: 'public',
  ratingsVisibility: 'public',
  backlogVisibility: 'public',
  defaultListVisibility: 'public',
  requireFollowApproval: false,
  showSpoilers: 'progress',
};

const userNotFound = () => notFound('No such user');

export function toUserSummary(row: UserSummaryRow): UserSummary {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: fileUrl(row.avatar_key),
  };
}

type PageInput = { limit: number; cursor?: string };

function decodeTimeCursor(cursor: string | undefined) {
  return cursor
    ? decodeCursor(cursor, ['at', 'id'], (c) => {
        if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
        if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
        return { at: c.at, id: c.id };
      })
    : null;
}

/** What a viewer may see of someone's profile (null: the profile does not exist for them). */
export interface ProfileAccess {
  access: Access;
  settings: Settings;
  details: boolean;
  favourites: boolean;
  connections: boolean;
  diary: boolean;
  ratings: boolean;
  backlog: boolean;
  reviews: boolean;
  lists: boolean;
  activity: boolean;
}

/** Profile sections with their own visibility setting that later phases serve. */
export type ProfileSection = 'diary' | 'ratings' | 'backlog' | 'reviews' | 'lists' | 'activity';

export function createSocialService({ db }: { db: Database }) {
  async function getSettings(executor: DbExecutor, userId: string): Promise<Settings> {
    const [row] = await executor.select().from(userSettings).where(eq(userSettings.userId, userId));
    if (!row) return { ...DEFAULT_SETTINGS };
    return {
      profileVisibility: row.profileVisibility,
      favouritesVisibility: row.favouritesVisibility,
      activityVisibility: row.activityVisibility,
      diaryVisibility: row.diaryVisibility,
      ratingsVisibility: row.ratingsVisibility,
      backlogVisibility: row.backlogVisibility,
      defaultListVisibility: row.defaultListVisibility,
      requireFollowApproval: row.requireFollowApproval,
      showSpoilers: row.showSpoilers,
    };
  }

  /** A visible user by username, or 404. */
  async function target(username: string) {
    const user = await repo.findVisibleUserByUsername(db, username);
    if (!user) throw userNotFound();
    return user;
  }

  async function profileAccess(
    viewerId: string | null,
    ownerId: string,
  ): Promise<ProfileAccess | null> {
    const access = await resolveAccess(db, viewerId, ownerId);
    if (access.blockedByOwner) return null;
    const settings = await getSettings(db, ownerId);
    const may = (visibility: Settings['profileVisibility']) =>
      canView(access.audience, effectiveVisibility(visibility, settings.requireFollowApproval));
    const details = !access.blockingOwner && may(settings.profileVisibility);
    return {
      access,
      settings,
      details,
      favourites: details && may(settings.favouritesVisibility),
      connections: details,
      diary: details && may(settings.diaryVisibility),
      ratings: details && may(settings.ratingsVisibility),
      backlog: details && may(settings.backlogVisibility),
      // Reviews and lists are part of the public profile: reviews have no setting of
      // their own, and each list has its own visibility on top (ADR-031).
      reviews: details,
      lists: details,
      activity: details && may(settings.activityVisibility),
    };
  }

  /**
   * The owner of a section the viewer may open. Anything hidden is
   * indistinguishable from a missing user (404), never a 403.
   */
  async function sectionOwner(viewerId: string | null, username: string, section: ProfileSection) {
    const owner = await target(username);
    const view = await profileAccess(viewerId, owner.id);
    if (!view?.[section]) throw userNotFound();
    return { owner, view };
  }

  /** Removes follows in both directions, keeping counters right (caller holds the pair lock). */
  async function severFollows(tx: DbExecutor, a: string, b: string) {
    for (const [follower, followee] of [
      [a, b],
      [b, a],
    ] as const) {
      const removed = await repo.deleteFollow(tx, follower, followee);
      if (removed === 'accepted') {
        await repo.adjustFollowCounts(tx, follower, followee, -1);
        await activityRepository.unfollowed(tx, follower, followee);
        await notificationRepository.unfollowed(tx, follower, followee);
      } else if (removed === 'pending') {
        await notificationRepository.followRequestEnded(tx, follower, followee);
      }
    }
  }

  async function connectionsPage(
    viewerId: string | null,
    username: string,
    direction: 'followers' | 'following',
    page: PageInput,
  ): Promise<Page<UserSummary>> {
    const owner = await target(username);
    const access = await profileAccess(viewerId, owner.id);
    // A hidden list is indistinguishable from a missing one.
    if (!access?.connections) throw userNotFound();
    const rows = await repo.connections(db, {
      userId: owner.id,
      direction,
      status: 'accepted',
      viewerId,
      after: decodeTimeCursor(page.cursor),
      limit: page.limit,
    });
    return toPage(rows, page.limit, toUserSummary, (row) => ({
      at: row.followed_at_text,
      id: row.id,
    }));
  }

  return {
    /** Summaries of visible users by id. */
    async summariesByIds(ids: string[]): Promise<Map<string, UserSummary>> {
      const rows = await repo.summariesByIds(db, ids);
      return new Map(rows.map((row) => [row.id, toUserSummary(row)]));
    },

    /** A user others can see (not deactivated or banned), by username. */
    findUser: (username: string) => repo.findVisibleUserByUsername(db, username),
    getSettings: (userId: string) => getSettings(db, userId),
    profileAccess,
    sectionOwner,

    relationship(access: Access): Relationship {
      return {
        isSelf: access.audience === 'self',
        following: access.following,
        followedBy: access.followedBy,
        blocking: access.blockingOwner,
        muting: access.muting,
      };
    },

    counts: (userId: string) => repo.counts(db, userId),

    /**
     * Saves privacy settings. Turning follow approval off accepts every
     * pending request, as the account no longer asks for approval.
     */
    async updateSettings(viewer: Viewer, changes: Partial<Settings>): Promise<Settings> {
      return db.transaction(async (tx) => {
        const current = await getSettings(tx, viewer.userId);
        const next = { ...current, ...changes };
        await tx
          .insert(userSettings)
          .values({ userId: viewer.userId, ...next })
          .onConflictDoUpdate({ target: userSettings.userId, set: next });
        if (current.requireFollowApproval && !next.requireFollowApproval) {
          const accepted = await repo.acceptAllPending(tx, viewer.userId);
          if (accepted.length > 0) {
            await repo.adjustFollowersCount(tx, viewer.userId, accepted.length);
            await activityRepository.followedMany(tx, accepted, viewer.userId);
            // Their requests are answered: the asked person's notices go, the askers hear back.
            await notificationRepository.followRequestsCleared(tx, viewer.userId);
            await notificationRepository.followAccepted(tx, viewer.userId, accepted);
            for (const followerId of accepted) {
              await tx.execute(sql`
                INSERT INTO user_stats (user_id, following_count) VALUES (${followerId}, 1)
                ON CONFLICT (user_id) DO UPDATE SET following_count = user_stats.following_count + 1
              `);
            }
          }
        }
        return next;
      });
    },

    /** Idempotent: following twice returns the existing state. */
    async follow(viewer: Viewer, username: string): Promise<FollowResult> {
      const owner = await target(username);
      if (owner.id === viewer.userId) {
        throw new AppError(400, SocialErrorCode.CannotFollowSelf, 'You cannot follow yourself');
      }
      return db.transaction(async (tx) => {
        await repo.lockPair(tx, viewer.userId, owner.id);
        const { aBlocksB: blocking, bBlocksA: blockedBy } = await repo.isBlockedEitherWay(
          tx,
          viewer.userId,
          owner.id,
        );
        if (blockedBy) throw userNotFound();
        if (blocking) {
          throw new AppError(
            409,
            SocialErrorCode.Blocked,
            'Unblock this account before following it',
          );
        }
        const existing = await repo.followStatus(tx, viewer.userId, owner.id);
        if (existing) return { status: existing };
        const status = (await repo.requiresApproval(tx, owner.id)) ? 'pending' : 'accepted';
        const inserted = await repo.insertFollow(tx, viewer.userId, owner.id, status);
        if (inserted === 'accepted') {
          await repo.adjustFollowCounts(tx, viewer.userId, owner.id, 1);
          await activityRepository.followed(tx, viewer.userId, owner.id);
          await notificationRepository.followed(tx, viewer.userId, owner.id);
        } else if (inserted === 'pending') {
          await notificationRepository.followRequested(tx, viewer.userId, owner.id);
        }
        return { status: inserted ?? status };
      });
    },

    /** Unfollows or withdraws a request. Idempotent. */
    async unfollow(viewer: Viewer, username: string): Promise<void> {
      const owner = await target(username);
      await db.transaction(async (tx) => {
        await repo.lockPair(tx, viewer.userId, owner.id);
        const removed = await repo.deleteFollow(tx, viewer.userId, owner.id);
        if (removed === 'accepted') {
          await repo.adjustFollowCounts(tx, viewer.userId, owner.id, -1);
          await activityRepository.unfollowed(tx, viewer.userId, owner.id);
          await notificationRepository.unfollowed(tx, viewer.userId, owner.id);
        } else if (removed === 'pending') {
          await notificationRepository.followRequestEnded(tx, viewer.userId, owner.id);
        }
      });
    },

    followers: (viewerId: string | null, username: string, page: PageInput) =>
      connectionsPage(viewerId, username, 'followers', page),
    following: (viewerId: string | null, username: string, page: PageInput) =>
      connectionsPage(viewerId, username, 'following', page),

    async followRequests(viewer: Viewer, page: PageInput): Promise<FollowRequestPage> {
      const rows = await repo.connections(db, {
        userId: viewer.userId,
        direction: 'followers',
        status: 'pending',
        viewerId: viewer.userId,
        after: decodeTimeCursor(page.cursor),
        limit: page.limit,
      });
      return toPage(
        rows,
        page.limit,
        (row) => ({
          user: toUserSummary(row),
          requestedAt: new Date(row.followed_at_text).toISOString(),
        }),
        (row) => ({ at: row.followed_at_text, id: row.id }),
      );
    },

    async approveRequest(viewer: Viewer, followerId: string): Promise<void> {
      await db.transaction(async (tx) => {
        await repo.lockPair(tx, viewer.userId, followerId);
        if (!(await repo.acceptFollow(tx, followerId, viewer.userId))) {
          throw notFound('No such follow request');
        }
        await repo.adjustFollowCounts(tx, followerId, viewer.userId, 1);
        await activityRepository.followed(tx, followerId, viewer.userId);
        await notificationRepository.followRequestEnded(tx, followerId, viewer.userId);
        await notificationRepository.followAccepted(tx, viewer.userId, [followerId]);
      });
    },

    async denyRequest(viewer: Viewer, followerId: string): Promise<void> {
      await db.transaction(async (tx) => {
        await repo.lockPair(tx, viewer.userId, followerId);
        if (!(await repo.deleteFollow(tx, followerId, viewer.userId, 'pending'))) {
          throw notFound('No such follow request');
        }
        await notificationRepository.followRequestEnded(tx, followerId, viewer.userId);
      });
    },

    /** Removes follows both ways and prevents new ones until unblocked. Idempotent. */
    async block(viewer: Viewer, username: string): Promise<void> {
      const owner = await target(username);
      if (owner.id === viewer.userId) throw badRequest('You cannot block yourself');
      await db.transaction(async (tx) => {
        await repo.lockPair(tx, viewer.userId, owner.id);
        await severFollows(tx, viewer.userId, owner.id);
        await repo.insertBlock(tx, viewer.userId, owner.id);
      });
    },

    async unblock(viewer: Viewer, username: string): Promise<void> {
      const owner = await target(username);
      await repo.deleteBlock(db, viewer.userId, owner.id);
    },

    async mute(viewer: Viewer, username: string): Promise<void> {
      const owner = await target(username);
      if (owner.id === viewer.userId) throw badRequest('You cannot mute yourself');
      await repo.insertMute(db, viewer.userId, owner.id);
    },

    async unmute(viewer: Viewer, username: string): Promise<void> {
      const owner = await target(username);
      await repo.deleteMute(db, viewer.userId, owner.id);
    },

    async blockedOrMuted(
      viewer: Viewer,
      table: 'blocks' | 'mutes',
      page: PageInput,
    ): Promise<Page<UserSummary>> {
      const rows = await repo.blockedOrMuted(
        db,
        table,
        viewer.userId,
        decodeTimeCursor(page.cursor),
        page.limit,
      );
      return toPage(rows, page.limit, toUserSummary, (row) => ({ at: row.at_text, id: row.id }));
    },

    reconcileStats: () => repo.reconcileStats(db),

    /** Before accounts are erased: takes their follows out of other users' counters. */
    releaseFollowCounts: (userIds: string[], tx: DbExecutor) =>
      repo.releaseFollowCounts(tx, userIds),
  };
}

export type SocialService = ReturnType<typeof createSocialService>;
