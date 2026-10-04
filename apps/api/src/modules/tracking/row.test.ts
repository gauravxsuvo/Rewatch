import { describe, expect, it } from 'vitest';
import {
  EMPTY_ROW,
  addDelta,
  isZeroDelta,
  nextRow,
  ratingBucket,
  statsDelta,
  zeroDelta,
  type TrackedRow,
} from './row';

const row = (overrides: Partial<TrackedRow> = {}): TrackedRow => ({ ...EMPTY_ROW, ...overrides });

describe('nextRow', () => {
  it('creates a row from nothing and drops it again when it says nothing', () => {
    expect(nextRow(null, { rating: 80 })).toEqual(row({ rating: 80 }));
    expect(nextRow(row({ rating: 80 }), { rating: null })).toBeNull();
    expect(nextRow(null, { rating: null })).toBeNull();
    expect(nextRow(null, {})).toBeNull();
  });

  it('keeps a row alive while any of status, rating or like remains', () => {
    expect(nextRow(row({ rating: 40, liked: true }), { rating: null })).toEqual(
      row({ liked: true }),
    );
    expect(nextRow(row({ status: 'completed', completionCount: 1 }), { status: null })).toBeNull();
    expect(nextRow(row({ liked: true, rating: 60 }), { liked: false })).toEqual(
      row({ rating: 60 }),
    );
  });

  it('counts one completion on entering completed, never more', () => {
    expect(nextRow(null, { status: 'completed' })?.completionCount).toBe(1);
    const watched = row({ status: 'completed', completionCount: 3 });
    expect(nextRow(watched, { status: 'completed' })?.completionCount).toBe(3);
    expect(nextRow(row({ status: 'paused' }), { status: 'completed' })?.completionCount).toBe(1);
  });

  it('ignores undefined fields and applies only what is given', () => {
    const before = row({ status: 'in_progress', rating: 70, liked: true, progressCount: 4 });
    expect(nextRow(before, {})).toEqual(before);
    expect(nextRow(before, { progressCount: 5 })).toEqual({ ...before, progressCount: 5 });
  });
});

describe('ratingBucket', () => {
  it('maps half-stars onto ten buckets', () => {
    expect(ratingBucket(10)).toBe(0);
    expect(ratingBucket(20)).toBe(1);
    expect(ratingBucket(50)).toBe(4);
    expect(ratingBucket(100)).toBe(9);
  });

  it('puts finer-grained values in the bucket above, like the reconcile query', () => {
    expect(ratingBucket(1)).toBe(0);
    expect(ratingBucket(11)).toBe(1);
    expect(ratingBucket(95)).toBe(9);
  });
});

describe('statsDelta', () => {
  it('is empty when nothing relevant changes', () => {
    expect(isZeroDelta(statsDelta(null, null))).toBe(true);
    expect(isZeroDelta(statsDelta(row({ rating: 50 }), row({ rating: 50 })))).toBe(true);
  });

  it('adds a first rating', () => {
    const delta = statsDelta(null, row({ rating: 80 }));
    expect(delta.ratingCount).toBe(1);
    expect(delta.ratingSum).toBe(80);
    expect(delta.histogram[7]).toBe(1);
  });

  it('moves a rating between buckets without changing the count', () => {
    const delta = statsDelta(row({ rating: 80 }), row({ rating: 30 }));
    expect(delta.ratingCount).toBe(0);
    expect(delta.ratingSum).toBe(-50);
    expect(delta.histogram[7]).toBe(-1);
    expect(delta.histogram[2]).toBe(1);
  });

  it('removes a rating, a like and a status when the row is deleted', () => {
    const delta = statsDelta(row({ rating: 100, liked: true, status: 'completed' }), null);
    expect(delta).toMatchObject({ ratingCount: -1, ratingSum: -100, likes: -1, completed: -1 });
    expect(delta.histogram[9]).toBe(-1);
  });

  it('tracks completed and in-progress separately', () => {
    expect(statsDelta(row({ status: 'in_progress' }), row({ status: 'completed' }))).toMatchObject({
      completed: 1,
      inProgress: -1,
    });
    expect(statsDelta(row({ status: 'paused' }), row({ status: 'dropped' }))).toMatchObject({
      completed: 0,
      inProgress: 0,
    });
  });

  it('adds deltas together', () => {
    const total = zeroDelta();
    addDelta(total, statsDelta(null, row({ rating: 80, liked: true })));
    addDelta(total, statsDelta(row({ rating: 80, liked: true }), null));
    expect(isZeroDelta(total)).toBe(true);
  });
});
