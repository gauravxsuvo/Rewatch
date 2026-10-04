import { describe, expect, it } from 'vitest';
import {
  combine,
  emptyContribution,
  featureKey,
  isEmptyContribution,
  periodKey,
  type Contribution,
  type FeatureRow,
  type PeriodRow,
} from './contribution';

const feature = (overrides: Partial<FeatureRow> = {}): FeatureRow => ({
  period: 'all',
  category: 'film',
  featureType: 'genre',
  featureId: '7',
  works: 1,
  ratedCount: 1,
  ratingSum: 80,
  ...overrides,
});

const period = (overrides: Partial<PeriodRow> = {}): PeriodRow => ({
  month: '2024-05-01',
  category: 'film',
  titles: 1,
  parts: 0,
  rewatches: 0,
  minutes: 100,
  ...overrides,
});

const contribution = (features: FeatureRow[] = [], periods: PeriodRow[] = []): Contribution => {
  const result = emptyContribution();
  for (const row of features) result.features.set(featureKey(row), row);
  for (const row of periods) result.periods.set(periodKey(row), row);
  return result;
};

describe('combine', () => {
  it('adds entries with the same key and keeps the others', () => {
    const sum = combine(
      contribution([feature(), feature({ featureId: '8' })], [period()]),
      contribution([feature({ works: 2, ratedCount: 0, ratingSum: 0 })], [period({ minutes: 20 })]),
      1,
    );
    expect(sum.features.get(featureKey(feature()))).toMatchObject({
      works: 3,
      ratedCount: 1,
      ratingSum: 80,
    });
    expect(sum.features.size).toBe(2);
    expect(sum.periods.get(periodKey(period()))?.minutes).toBe(120);
  });

  it('subtracts, and drops entries that end at zero', () => {
    const a = contribution([feature(), feature({ featureId: '8' })], [period()]);
    const diff = combine(a, contribution([feature()], [period()]), -1);
    expect([...diff.features.keys()]).toEqual([featureKey(feature({ featureId: '8' }))]);
    expect(diff.periods.size).toBe(0);
    expect(isEmptyContribution(combine(a, a, -1))).toBe(true);
  });

  it('keeps negative entries: what a change took away', () => {
    const removed = combine(contribution(), contribution([feature()], [period()]), -1);
    expect(removed.features.get(featureKey(feature()))).toMatchObject({
      works: -1,
      ratedCount: -1,
      ratingSum: -80,
    });
    expect(removed.periods.get(periodKey(period()))).toMatchObject({ titles: -1, minutes: -100 });
  });

  it('combines the current-state counters', () => {
    const a = emptyContribution();
    a.counters = { liked: 3, watching: 1, paused: 0, dropped: 0, backlog: 4 };
    const b = emptyContribution();
    b.counters = { liked: 1, watching: 1, paused: 0, dropped: 2, backlog: 0 };
    expect(combine(a, b, -1).counters).toEqual({
      liked: 2,
      watching: 0,
      paused: 0,
      dropped: -2,
      backlog: 4,
    });
    expect(isEmptyContribution(combine(a, a, -1))).toBe(true);
  });

  it('never changes its inputs', () => {
    const a = contribution([feature()], [period()]);
    const b = contribution([feature()], [period()]);
    combine(a, b, 1);
    combine(a, b, -1);
    expect(a.features.get(featureKey(feature()))?.works).toBe(1);
    expect(b.features.get(featureKey(feature()))?.works).toBe(1);
    expect(a.periods.get(periodKey(period()))?.minutes).toBe(100);
  });
});

describe('keys', () => {
  it('tell rows apart by every part of their identity', () => {
    const keys = new Set([
      featureKey(feature()),
      featureKey(feature({ period: '2024' })),
      featureKey(feature({ category: 'anime' })),
      featureKey(feature({ featureType: 'format' })),
      featureKey(feature({ featureId: '8' })),
    ]);
    expect(keys.size).toBe(5);
    expect(periodKey(period())).not.toBe(periodKey(period({ category: 'album' })));
    expect(periodKey(period())).not.toBe(periodKey(period({ month: '2024-06-01' })));
  });
});
