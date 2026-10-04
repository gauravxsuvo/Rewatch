import { TrackingErrorCode, type TrackStatus } from '@rewatch/contracts';
import type { DbExecutor } from '../../db/client';
import { AppError } from '../../lib/errors';
import type { StatsTracker } from '../statistics/tracker';
import { trackingRepository as repo, type ContainerRef, type MediaInfo } from './repository';
import { EMPTY_ROW, LEAVES_BACKLOG, nextRow, type RowPatch, type TrackedRow } from './row';
import type { StatsLedger } from './stats';

/**
 * The rules of tracking, run inside one transaction that already holds the
 * user's tracking lock (see `TrackingService.run`). Diary and backlog changes
 * go through the same functions, so statuses, roll-ups, the backlog and the
 * aggregates can never disagree.
 *
 * Two bookkeepers watch every change: the `ledger` keeps the works' aggregates
 * (`media_stats`), and `stats` the person's own statistics. Anything that writes
 * a work's `user_media` row, diary entries or backlog item must first
 * `ctx.stats.touch` that work (ADR-050).
 */
export interface TrackingContext {
  tx: DbExecutor;
  userId: string;
  ledger: StatsLedger;
  stats: StatsTracker;
}

export interface Change {
  status?: TrackStatus | null;
  rating?: number | null;
  liked?: boolean;
}

const containerRef = (info: Pick<MediaInfo, 'id' | 'kind'>): ContainerRef => ({
  id: info.id,
  kind: info.kind as ContainerRef['kind'],
});

export function invalidStatus(info: Pick<MediaInfo, 'kind'>, status: string) {
  const message = `A ${info.kind} cannot be marked "${status}"`;
  return new AppError(400, TrackingErrorCode.InvalidStatus, message, {
    fields: [{ path: 'body.status', message }],
  });
}

/**
 * Writes one row: applies the patch, keeps the aggregates, takes the work off
 * the backlog when it is started or finished, and deletes rows that say nothing.
 */
export async function saveRow(
  ctx: TrackingContext,
  mediaId: string,
  patch: RowPatch,
): Promise<TrackedRow | null> {
  const { tx, userId, ledger } = ctx;
  await ctx.stats.touch([mediaId]);
  const before = await repo.getRow(tx, userId, mediaId);
  let after = nextRow(before, patch);
  if (after && (before?.status === 'completed') !== (after.status === 'completed')) {
    // The diary is history and outlives the status: re-enter or leave "completed"
    // with the number of times the user logged it (at least once while completed).
    const logged = await repo.diaryCount(tx, userId, mediaId);
    after = { ...after, completionCount: Math.max(logged, after.status === 'completed' ? 1 : 0) };
  }
  if (!after) {
    if (before) await repo.deleteRow(tx, userId, mediaId);
  } else {
    await repo.upsertRow(tx, userId, mediaId, after);
  }
  ledger.recordRow(mediaId, before, after);

  if (
    after?.status &&
    before?.status !== after.status &&
    LEAVES_BACKLOG.includes(after.status) &&
    (await repo.removeFromBacklog(tx, userId, mediaId))
  ) {
    ledger.recordBacklog(mediaId, -1);
  }
  return after;
}

/** Applies a status / rating / like change to any kind of work. */
export async function applyChange(
  ctx: TrackingContext,
  info: MediaInfo,
  change: Change,
): Promise<void> {
  const { status, ...fields } = change;
  if (status && !info.allowedStatuses.includes(status)) throw invalidStatus(info, status);
  if (fields.rating !== undefined || fields.liked !== undefined) {
    await saveRow(ctx, info.id, fields);
  }
  if (status !== undefined) await setStatus(ctx, info, status);
}

async function setStatus(
  ctx: TrackingContext,
  info: MediaInfo,
  status: TrackStatus | null,
): Promise<void> {
  if (info.tracksProgress) return setContainerStatus(ctx, info, status);
  await saveRow(ctx, info.id, { status });
  if (info.kind === 'episode') await rollUp(ctx, info);
}

/**
 * A series or season is "completed" by watching its episodes, so setting that
 * status marks every aired episode watched, and clearing the status (null)
 * unmarks them (ratings and likes stay). Other statuses are the user's own words.
 */
async function setContainerStatus(
  ctx: TrackingContext,
  info: MediaInfo,
  status: TrackStatus | null,
): Promise<void> {
  const ref = containerRef(info);
  if (status === 'completed') {
    const episodes = await repo.episodesInOrder(ctx.tx, ref);
    await completeEpisodes(ctx, ref, episodes);
    // Explicit even when nothing has aired yet.
    await saveRow(ctx, ref.id, { status: 'completed', progressCount: episodes.length });
  } else if (status === null) {
    await clearDescendants(ctx, ref);
    await saveRow(ctx, ref.id, { status: null, progressCount: 0 });
  } else {
    await saveRow(ctx, ref.id, { status });
    return; // started, paused or dropped: progress is unchanged, nothing to roll up
  }
  await rollUp(ctx, info);
}

/**
 * Marks the aired episodes of a series or season watched, up to and including
 * `through` when given (in series order); then brings the seasons in line.
 * Throws if `through` is not one of them.
 */
export async function markEpisodesWatched(
  ctx: TrackingContext,
  info: MediaInfo,
  through: string | undefined,
): Promise<void> {
  const ref = containerRef(info);
  let episodes = await repo.episodesInOrder(ctx.tx, ref);
  if (through !== undefined) {
    const index = episodes.findIndex((episode) => episode.id === through);
    if (index < 0) {
      throw new AppError(
        400,
        TrackingErrorCode.InvalidProgress,
        `That is not an aired episode of this ${info.kind}`,
        {
          fields: [{ path: 'body.through', message: `Not an aired episode of this ${info.kind}` }],
        },
      );
    }
    episodes = episodes.slice(0, index + 1);
  }
  await completeEpisodes(ctx, ref, episodes);
  await recomputeContainer(ctx, ref);
  await rollUp(ctx, info);
}

async function completeEpisodes(
  ctx: TrackingContext,
  ref: ContainerRef,
  episodes: Array<{ id: string; seasonId: string }>,
): Promise<void> {
  await ctx.stats.touch(episodes.map((episode) => episode.id));
  const added = await repo.completeEpisodes(
    ctx.tx,
    ctx.userId,
    episodes.map((episode) => episode.id),
  );
  ctx.ledger.recordCompleted(added, 1);
  if (ref.kind !== 'series') return;
  // Every season that now has watched episodes may be finished.
  for (const seasonId of new Set(episodes.map((episode) => episode.seasonId))) {
    await recomputeContainer(ctx, { id: seasonId, kind: 'season' });
  }
}

async function clearDescendants(ctx: TrackingContext, ref: ContainerRef): Promise<void> {
  await ctx.stats.touch(await repo.trackedDescendants(ctx.tx, ctx.userId, ref));
  const cleared = await repo.clearDescendantStatuses(ctx.tx, ctx.userId, ref);
  for (const { mediaId, status } of cleared) {
    ctx.ledger.recordRow(mediaId, { ...EMPTY_ROW, status }, null);
  }
}

/** After an episode (or season) changed: refresh the season and series it belongs to. */
export async function rollUp(ctx: TrackingContext, info: MediaInfo): Promise<void> {
  if (info.kind === 'episode' && info.parentId) {
    await recomputeContainer(ctx, { id: info.parentId, kind: 'season' });
    if (info.grandparentId) {
      await recomputeContainer(ctx, { id: info.grandparentId, kind: 'series' });
    }
  } else if (info.kind === 'season' && info.parentId) {
    await recomputeContainer(ctx, { id: info.parentId, kind: 'series' });
  }
}

/**
 * Derives a season's or series' progress and status from its episodes:
 *  - every aired episode watched → completed;
 *  - was completed but is no longer complete → in progress (or nothing, if none left);
 *  - some episodes watched while not started, paused or dropped → in progress.
 * A status the user chose (in progress, paused, dropped) is otherwise kept.
 */
export async function recomputeContainer(ctx: TrackingContext, ref: ContainerRef): Promise<void> {
  const { completed, total } = await repo.progress(ctx.tx, ctx.userId, ref);
  const before = await repo.getRow(ctx.tx, ctx.userId, ref.id);
  const current = before?.status ?? null;
  let status: TrackStatus | null = current;
  if (total > 0 && completed >= total) status = 'completed';
  else if (current === 'completed') status = completed > 0 ? 'in_progress' : null;
  else if (completed > 0 && (current === null || current === 'paused' || current === 'dropped')) {
    status = 'in_progress';
  }
  if (status !== current || completed !== (before?.progressCount ?? 0)) {
    await saveRow(ctx, ref.id, { status, progressCount: completed });
  }
}
