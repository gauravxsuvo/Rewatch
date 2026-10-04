import { RATING_BUCKETS, type TrackStatus } from '@rewatch/contracts';

/**
 * The tracked state of one work for one user, and how it changes. Everything
 * here is pure so the rules can be tested without a database.
 */
export interface TrackedRow {
  status: TrackStatus | null;
  /** 10–100 in steps of 10. */
  rating: number | null;
  liked: boolean;
  completionCount: number;
  /** Episodes watched (series and seasons). */
  progressCount: number;
}

export interface RowPatch {
  status?: TrackStatus | null;
  rating?: number | null;
  liked?: boolean;
  progressCount?: number;
}

export const EMPTY_ROW: TrackedRow = {
  status: null,
  rating: null,
  liked: false,
  completionCount: 0,
  progressCount: 0,
};

/** A row that says nothing is deleted, not kept. */
export const isEmptyRow = (row: TrackedRow) =>
  row.status === null && row.rating === null && !row.liked;

/** Statuses that mean "this is no longer something I only want to watch". */
export const LEAVES_BACKLOG: readonly TrackStatus[] = ['completed', 'in_progress'];

/**
 * Applies a patch. Returns null when nothing is left to store. Entering
 * `completed` counts one completion; leaving it is reconciled with the diary
 * by the caller (history wins over the status).
 */
export function nextRow(before: TrackedRow | null, patch: RowPatch): TrackedRow | null {
  const base = before ?? EMPTY_ROW;
  const next: TrackedRow = {
    status: patch.status !== undefined ? patch.status : base.status,
    rating: patch.rating !== undefined ? patch.rating : base.rating,
    liked: patch.liked !== undefined ? patch.liked : base.liked,
    completionCount: base.completionCount,
    progressCount: patch.progressCount !== undefined ? patch.progressCount : base.progressCount,
  };
  if (next.status === 'completed' && base.status !== 'completed') {
    next.completionCount = Math.max(next.completionCount, 1);
  }
  return isEmptyRow(next) ? null : next;
}

/** Bucket 0–9 of a rating: half a star is bucket 0, five stars bucket 9. */
export function ratingBucket(rating: number): number {
  return Math.min(Math.max(Math.ceil(rating / 10), 1), RATING_BUCKETS) - 1;
}

/** The change to a work's aggregates caused by one user's row changing. */
export interface StatsDelta {
  ratingCount: number;
  ratingSum: number;
  histogram: number[];
  completed: number;
  inProgress: number;
  backlog: number;
  likes: number;
}

export const zeroDelta = (): StatsDelta => ({
  ratingCount: 0,
  ratingSum: 0,
  histogram: new Array<number>(RATING_BUCKETS).fill(0),
  completed: 0,
  inProgress: 0,
  backlog: 0,
  likes: 0,
});

export function addDelta(into: StatsDelta, delta: StatsDelta): void {
  into.ratingCount += delta.ratingCount;
  into.ratingSum += delta.ratingSum;
  into.completed += delta.completed;
  into.inProgress += delta.inProgress;
  into.backlog += delta.backlog;
  into.likes += delta.likes;
  delta.histogram.forEach((count, bucket) => {
    into.histogram[bucket] = (into.histogram[bucket] ?? 0) + count;
  });
}

export const isZeroDelta = (delta: StatsDelta) =>
  delta.ratingCount === 0 &&
  delta.ratingSum === 0 &&
  delta.completed === 0 &&
  delta.inProgress === 0 &&
  delta.backlog === 0 &&
  delta.likes === 0 &&
  delta.histogram.every((count) => count === 0);

/** What changes in the aggregates when a user's row goes from `before` to `after`. */
export function statsDelta(before: TrackedRow | null, after: TrackedRow | null): StatsDelta {
  const delta = zeroDelta();
  if (before && before.rating !== null) {
    delta.ratingCount -= 1;
    delta.ratingSum -= before.rating;
    delta.histogram[ratingBucket(before.rating)]! -= 1;
  }
  if (after && after.rating !== null) {
    delta.ratingCount += 1;
    delta.ratingSum += after.rating;
    delta.histogram[ratingBucket(after.rating)]! += 1;
  }
  delta.completed += Number(after?.status === 'completed') - Number(before?.status === 'completed');
  delta.inProgress +=
    Number(after?.status === 'in_progress') - Number(before?.status === 'in_progress');
  delta.likes += Number(after?.liked ?? false) - Number(before?.liked ?? false);
  return delta;
}
