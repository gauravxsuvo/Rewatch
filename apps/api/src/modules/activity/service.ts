import {
  ACTIVITY_TYPE_VERBS,
  ReviewErrorCode,
  type Activity,
  type ActivityQuery,
  type LikeResult,
  type Page,
  type UserSummary,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { decodeCursor, toPage } from '../../lib/cursor';
import { AppError, notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { fileUrl } from '../../lib/storage';
import type { Viewer } from '../auth/types';
import { notificationRepository } from '../notifications/repository';
import type { DiaryService } from '../diary/service';
import type { ListsService } from '../lists/service';
import type { MediaService } from '../media/service';
import type { ProfilesService } from '../profiles/service';
import type { ReviewsService } from '../reviews/service';
import type { SocialService } from '../social/service';
import type { TrackingService } from '../tracking/service';
import {
  activityRepository as repo,
  type ActivityCursor,
  type ActivityRow,
  type ActivityScope,
} from './repository';

export interface ActivityServiceDeps {
  db: Database;
  media: MediaService;
  social: SocialService;
  profiles: ProfilesService;
  tracking: TrackingService;
  diary: DiaryService;
  reviews: ReviewsService;
  lists: ListsService;
}

const activityNotFound = () => notFound('No such activity');

function decodeActivityCursor(cursor: string | undefined): ActivityCursor | null {
  return cursor
    ? decodeCursor(cursor, ['at', 'id'], (c) => {
        if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
        if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
        return { at: c.at, id: c.id };
      })
    : null;
}

/**
 * The feed and people's activity pages. An activity is a pointer to its subject
 * (ADR-033): the repository decides which activities the viewer may see, and
 * this service reads what to show from the subjects, through the modules that
 * own them, so what a card says is always what the subject says now.
 */
export function createActivityService({
  db,
  media,
  social,
  profiles,
  tracking,
  diary,
  reviews,
  lists,
}: ActivityServiceDeps) {
  /** Turns rows into cards. A card whose subject cannot be read any more is left out. */
  async function present(viewer: Viewer | null, rows: ActivityRow[]): Promise<Activity[]> {
    if (rows.length === 0) return [];
    const of = (verb: ActivityRow['verb']) => rows.filter((row) => row.verb === verb);
    const logged = of('logged');
    const rated = of('rated');
    const reviewed = of('reviewed');
    const listed = [...of('created_list'), ...of('added_to_list')];
    const added = of('added_to_list');
    const favourited = of('favourited');
    const followed = of('followed');

    const [entries, ratings, works, reviewsById, listsById, additions, shelves, targets] =
      await Promise.all([
        diary.byIds(
          logged.map((row) => row.entity_id),
          new Set(logged.filter((row) => row.ratings_visible).map((row) => row.entity_id)),
        ),
        tracking.ratingsOf(rated.map((row) => ({ userId: row.actor_id, mediaId: row.entity_id }))),
        media.summariesByIds(rated.map((row) => row.entity_id)),
        reviews.byIds(
          viewer,
          reviewed.map((row) => row.entity_id),
        ),
        lists.byIds(viewer, [...new Set(listed.map((row) => row.entity_id))]),
        lists.additions(
          added.map((row) => ({
            activityId: row.id,
            listId: row.entity_id,
            actorId: row.actor_id,
            from: row.created_at,
            to: row.bumped_at,
          })),
        ),
        profiles.shelves(favourited.map((row) => ({ userId: row.actor_id, category: row.scope! }))),
        social.summariesByIds(followed.map((row) => row.entity_id)),
      ]);
    const workById = new Map(works.map((item) => [item.id, item]));

    return rows.flatMap((row): Activity[] => {
      const actor: UserSummary = {
        id: row.actor_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: fileUrl(row.avatar_key),
      };
      const common = {
        id: row.id,
        actor,
        at: new Date(row.bumped_at).toISOString(),
        likeCount: row.like_count,
        likedByMe: row.liked_by_me,
      };
      switch (row.verb) {
        case 'logged': {
          const entry = entries.get(row.entity_id);
          return entry ? [{ ...common, verb: 'logged', entry }] : [];
        }
        case 'rated': {
          const rating = ratings.get(`${row.actor_id}:${row.entity_id}`);
          const work = workById.get(row.entity_id);
          return rating !== undefined && work
            ? [{ ...common, verb: 'rated', media: work, rating }]
            : [];
        }
        case 'reviewed': {
          const review = reviewsById.get(row.entity_id);
          return review ? [{ ...common, verb: 'reviewed', review }] : [];
        }
        case 'created_list': {
          const list = listsById.get(row.entity_id);
          return list ? [{ ...common, verb: 'created_list', list }] : [];
        }
        case 'added_to_list': {
          const list = listsById.get(row.entity_id);
          const addition = additions.get(row.id);
          return list && addition
            ? [
                {
                  ...common,
                  verb: 'added_to_list',
                  list,
                  count: addition.count,
                  items: addition.items,
                },
              ]
            : [];
        }
        case 'favourited': {
          const items = shelves.get(`${row.actor_id}:${row.scope}`);
          return items && row.scope
            ? [{ ...common, verb: 'favourited', category: row.scope, items }]
            : [];
        }
        case 'followed': {
          const target = targets.get(row.entity_id);
          return target ? [{ ...common, verb: 'followed', target }] : [];
        }
      }
    });
  }

  async function page(
    viewer: Viewer | null,
    scope: ActivityScope,
    query: ActivityQuery,
  ): Promise<Page<Activity>> {
    const rows = await repo.page(db, {
      viewerId: viewer?.userId ?? null,
      scope,
      verbs: query.type ? ACTIVITY_TYPE_VERBS[query.type] : undefined,
      kind: query.kind,
      after: decodeActivityCursor(query.cursor),
      limit: query.limit,
    });
    const slice = toPage(
      rows,
      query.limit,
      (row) => row,
      (row) => ({ at: row.bumped_at, id: row.id }),
    );
    return { items: await present(viewer, slice.items), nextCursor: slice.nextCursor };
  }

  return {
    /** What the people you follow have been doing, newest first. */
    feed: (viewer: Viewer, query: ActivityQuery) => page(viewer, { feedOf: viewer.userId }, query),

    /** One person's activity, as far as their profile and activity settings let the viewer see. */
    async forUser(
      viewer: Viewer | null,
      username: string,
      query: ActivityQuery,
    ): Promise<Page<Activity>> {
      const { owner } = await social.sectionOwner(viewer?.userId ?? null, username, 'activity');
      return page(viewer, { user: owner.id }, query);
    },

    /** Idempotent. You cannot like your own activity. */
    async like(viewer: Viewer, id: string): Promise<LikeResult> {
      const stub = await repo.visibleStub(db, viewer.userId, id);
      if (!stub) throw activityNotFound();
      if (stub.actor_id === viewer.userId) {
        throw new AppError(400, ReviewErrorCode.OwnContent, 'You cannot like your own activity');
      }
      const { likeCount } = await db.transaction(async (tx) => {
        const result = await repo.addLike(tx, id, viewer.userId);
        if (result.added) {
          await notificationRepository.activityLiked(tx, viewer.userId, id, stub.actor_id);
        }
        return result;
      });
      return { liked: true, likeCount };
    },

    /** Idempotent. Works even if the person has since blocked you or made their activity private. */
    async unlike(viewer: Viewer, id: string): Promise<LikeResult> {
      const result = await db.transaction(async (tx) => {
        const removed = await repo.removeLike(tx, id, viewer.userId);
        if (removed) await notificationRepository.activityUnliked(tx, viewer.userId, id);
        return removed;
      });
      if (!result) throw activityNotFound();
      return { liked: false, likeCount: result.likeCount };
    },

    /** Nightly: drops activities whose subject is gone and repairs like counters. */
    maintain: () => repo.reconcile(db),

    /** Before accounts are erased: their likes leave other people's counters. */
    releaseUsers: (userIds: string[], tx: DbExecutor) => repo.releaseUsers(tx, userIds),
  };
}

export type ActivityService = ReturnType<typeof createActivityService>;
