import {
  RATING_BUCKETS,
  type MediaProgressDetail,
  type MediaState,
  type MediaStateUpdate,
  type MediaStats,
  type MediaKind,
  type Page,
  type ProgressResult,
  type ProgressUpdate,
  type RatedItem,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { decodeCursor, toPage, type CursorPayload } from '../../lib/cursor';
import { badRequest, notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { activityRepository } from '../activity/repository';
import type { Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import type { SocialService } from '../social/service';
import { StatsTracker } from '../statistics/tracker';
import { applyChange, markEpisodesWatched, type TrackingContext } from './engine';
import { trackingRepository as repo, type ContainerRef, type MediaInfo } from './repository';
import { StatsLedger } from './stats';

export interface TrackingServiceDeps {
  db: Database;
  media: MediaService;
  social: SocialService;
  log?: { warn(obj: object, msg: string): void };
}

/** Stars out of five, to two decimals (ratings are stored 10–100 in half-star steps). */
const stars = (sum: number, count: number) =>
  count > 0 ? Math.round((sum / count / 20) * 100) / 100 : null;

export function createTrackingService({ db, media, social, log }: TrackingServiceDeps) {
  async function infoOf(executor: DbExecutor, mediaId: string): Promise<MediaInfo> {
    const info = await repo.mediaInfo(executor, mediaId);
    if (!info) throw notFound('No such media');
    return info;
  }

  const containerOf = (info: MediaInfo): ContainerRef => ({
    id: info.id,
    kind: info.kind as ContainerRef['kind'],
  });

  function requireContainer(info: MediaInfo): ContainerRef {
    if (!info.tracksProgress) throw badRequest('Only series and seasons have episode progress');
    return containerOf(info);
  }

  async function stateOf(
    executor: DbExecutor,
    userId: string,
    info: MediaInfo,
  ): Promise<MediaState> {
    const row = await repo.getRow(executor, userId, info.id);
    const inBacklog = await repo.inBacklog(executor, userId, info.id);
    const progress = info.tracksProgress
      ? await repo.progress(executor, userId, containerOf(info))
      : null;
    return {
      mediaId: info.id,
      kind: info.kind,
      verb: info.verb,
      allowedStatuses: info.allowedStatuses,
      status: row?.status ?? null,
      rating: row?.rating ?? null,
      liked: row?.liked ?? false,
      completionCount: row?.completionCount ?? 0,
      firstCompletedOn: row?.firstCompletedOn ?? null,
      lastCompletedOn: row?.lastCompletedOn ?? null,
      inBacklog,
      progress,
    };
  }

  async function progressOf(
    executor: DbExecutor,
    userId: string,
    ref: ContainerRef,
  ): Promise<MediaProgressDetail> {
    const { completed, total } = await repo.progress(executor, userId, ref);
    const children = await repo.childProgress(executor, userId, ref);
    return { completed, total, children };
  }

  /**
   * Runs tracking work for one user in a transaction: their writes are
   * serialised, and the aggregates the work changed (the works' and the
   * person's own statistics) are updated before it commits. Diary and backlog
   * changes use this too.
   */
  function run<T>(userId: string, work: (ctx: TrackingContext) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      await repo.lockUser(tx, userId);
      const ctx: TrackingContext = {
        tx,
        userId,
        ledger: new StatsLedger(),
        stats: new StatsTracker(tx, userId, (error) =>
          log?.warn({ err: error, userId }, 'statistics update failed; they will be rebuilt'),
        ),
      };
      const result = await work(ctx);
      await ctx.ledger.flush(tx);
      await ctx.stats.settle();
      return result;
    });
  }

  /**
   * A rating the person just gave or changed is news (one activity per work,
   * moved up when it changes); taking it back removes it. `before` is the
   * rating they had when the change began.
   */
  async function announceRating(
    tx: DbExecutor,
    userId: string,
    mediaId: string,
    before: number | null,
  ): Promise<void> {
    const after = (await repo.getRow(tx, userId, mediaId))?.rating ?? null;
    if (after === null) {
      if (before !== null) await activityRepository.unrated(tx, userId, mediaId);
    } else if (after !== before) {
      await activityRepository.rated(tx, userId, mediaId);
    }
  }

  function decodeRatedCursor(cursor: string | undefined, sort: 'recent' | 'highest') {
    if (!cursor) return null;
    return decodeCursor(cursor, sort === 'recent' ? ['at', 'id'] : ['r', 'at', 'id'], (c) => {
      if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
      if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
      if (sort === 'highest' && (typeof c.r !== 'number' || !Number.isInteger(c.r))) {
        throw new Error('r');
      }
      return { rating: sort === 'highest' ? (c.r as number) : 0, at: c.at, id: c.id };
    });
  }

  return {
    run,
    infoOf,
    stateOf,

    /** The viewer's own status, rating, like, backlog flag and progress for a work. */
    async getState(viewer: Viewer, mediaId: string): Promise<MediaState> {
      return stateOf(db, viewer.userId, await infoOf(db, mediaId));
    },

    /** Partial upsert; `null` clears a field, and clearing everything removes the state. */
    async updateState(
      viewer: Viewer,
      mediaId: string,
      changes: MediaStateUpdate,
    ): Promise<MediaState> {
      return run(viewer.userId, async (ctx) => {
        const info = await infoOf(ctx.tx, mediaId);
        const before = (await repo.getRow(ctx.tx, viewer.userId, info.id))?.rating ?? null;
        await applyChange(ctx, info, changes);
        await announceRating(ctx.tx, viewer.userId, info.id, before);
        return stateOf(ctx.tx, viewer.userId, info);
      });
    },

    /** Clears status, rating and like (diary entries and the backlog are separate and stay). */
    async clearState(viewer: Viewer, mediaId: string): Promise<MediaState> {
      return run(viewer.userId, async (ctx) => {
        const info = await infoOf(ctx.tx, mediaId);
        const before = (await repo.getRow(ctx.tx, viewer.userId, info.id))?.rating ?? null;
        await applyChange(ctx, info, { status: null, rating: null, liked: false });
        await announceRating(ctx.tx, viewer.userId, info.id, before);
        return stateOf(ctx.tx, viewer.userId, info);
      });
    },

    async getProgress(viewer: Viewer, mediaId: string): Promise<MediaProgressDetail> {
      return progressOf(db, viewer.userId, requireContainer(await infoOf(db, mediaId)));
    },

    /** Marks episodes of a series or season watched (all, or up to `through`) or clears them. */
    async updateProgress(
      viewer: Viewer,
      mediaId: string,
      body: ProgressUpdate,
    ): Promise<ProgressResult> {
      return run(viewer.userId, async (ctx) => {
        const info = await infoOf(ctx.tx, mediaId);
        const ref = requireContainer(info);
        if (body.mode === 'clear') await applyChange(ctx, info, { status: null });
        else if (body.through) await markEpisodesWatched(ctx, info, body.through);
        else await applyChange(ctx, info, { status: 'completed' });
        return {
          state: await stateOf(ctx.tx, viewer.userId, info),
          progress: await progressOf(ctx.tx, viewer.userId, ref),
        };
      });
    },

    /** Current ratings for (person, work) pairs, keyed `userId:mediaId`. */
    ratingsOf: (pairs: Array<{ userId: string; mediaId: string }>) => repo.ratingsOf(db, pairs),

    /** Public aggregates for a work (zeros when nobody has tracked it). */
    async stats(mediaId: string): Promise<MediaStats> {
      const info = await infoOf(db, mediaId);
      const row = await repo.stats(db, info.id);
      const histogram = row?.rating_histogram ?? new Array<number>(RATING_BUCKETS).fill(0);
      return {
        mediaId: info.id,
        ratingCount: row?.rating_count ?? 0,
        ratingAverage: row ? stars(row.rating_sum, row.rating_count) : null,
        histogram,
        completedCount: row?.completed_count ?? 0,
        inProgressCount: row?.in_progress_count ?? 0,
        backlogCount: row?.backlog_count ?? 0,
        likeCount: row?.like_count ?? 0,
        reviewCount: row?.review_count ?? 0,
      };
    },

    /** A user's rated works, as far as the viewer may see them. */
    async ratings(
      viewer: Viewer | null,
      username: string,
      query: { kind?: MediaKind; sort: 'recent' | 'highest'; limit: number; cursor?: string },
    ): Promise<Page<RatedItem>> {
      const { owner } = await social.sectionOwner(viewer?.userId ?? null, username, 'ratings');
      const rows = await repo.ratedPage(db, owner.id, {
        kind: query.kind,
        sort: query.sort,
        after: decodeRatedCursor(query.cursor, query.sort),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row): CursorPayload =>
          query.sort === 'recent'
            ? { at: row.rated_at, id: row.media_id }
            : { r: row.rating, at: row.rated_at, id: row.media_id },
      );
      const summaries = new Map(
        (await media.summariesByIds(page.items.map((row) => row.media_id))).map((item) => [
          item.id,
          item,
        ]),
      );
      return {
        items: page.items.flatMap((row) => {
          const item = summaries.get(row.media_id);
          return item
            ? [
                {
                  media: item,
                  rating: row.rating,
                  liked: row.liked,
                  ratedAt: new Date(row.rated_at).toISOString(),
                },
              ]
            : [];
        }),
        nextCursor: page.nextCursor,
      };
    },

    /** Nightly: repairs aggregates and series progress that drifted. Returns what was repaired. */
    async reconcile(): Promise<{ stats: number; progress: number }> {
      return {
        stats: await repo.recomputeStats(db),
        progress: await repo.reconcileProgress(db),
      };
    },

    /** After works were merged (inside the merge's transaction): their aggregates follow the rows that moved. */
    async refreshStatsForWorks(mediaIds: string[], tx: DbExecutor): Promise<void> {
      if (mediaIds.length === 0) return;
      await repo.recomputeStats(tx, { mediaIds });
    },

    /** Series and season progress counts, brought in line with the episodes people have watched. */
    async repairProgress(): Promise<number> {
      return repo.reconcileProgress(db);
    },

    /**
     * Before accounts are erased: takes their ratings, completions and backlog
     * entries out of the aggregates of every work they touched.
     */
    async releaseStats(userIds: string[], tx: DbExecutor): Promise<void> {
      const mediaIds = await repo.mediaTouchedBy(tx, userIds);
      if (mediaIds.length === 0) return;
      await repo.recomputeStats(tx, { mediaIds, excludeUsers: userIds });
    },

    /**
     * After a ban or an unban (the account's status already changed in `tx`):
     * brings the aggregates of every work the person touched in line with who
     * counts now. Banned accounts do not count, so a ban cannot be used to
     * leave rating bombs behind, and an unban restores the person's ratings.
     */
    async refreshStatsOf(userId: string, tx: DbExecutor): Promise<void> {
      const mediaIds = await repo.mediaTouchedBy(tx, [userId]);
      if (mediaIds.length === 0) return;
      await repo.recomputeStats(tx, { mediaIds });
    },
  };
}

export type TrackingService = ReturnType<typeof createTrackingService>;
