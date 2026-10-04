import type { Stats } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  barPercents,
  chartSummary,
  decadeLabel,
  entryHref,
  formatAverage,
  formatHours,
  isEmptyStats,
  labelEvery,
  parseCategory,
  parsePeriod,
  parseRank,
  periodLabel,
  plural,
  pointLabel,
  pointName,
  spokenDuration,
  statsHref,
} from './stats';

describe('reading a view from the address', () => {
  it('takes a year or all time, and nothing else, for the period', () => {
    expect(parsePeriod(undefined)).toBe('all');
    expect(parsePeriod('all')).toBe('all');
    expect(parsePeriod('2024')).toBe('2024');
    for (const bad of ['', '24', '20245', '2024-05', 'abc', '1800', '2101', ' 2024']) {
      expect(parsePeriod(bad), bad).toBe('all');
    }
  });

  it('knows the four categories and the two rankings', () => {
    expect(parseCategory('anime')).toBe('anime');
    expect(parseCategory('album')).toBe('album');
    expect(parseCategory('song')).toBeUndefined();
    expect(parseCategory(undefined)).toBeUndefined();
    expect(parseRank('rating')).toBe('rating');
    expect(parseRank('best')).toBe('watched');
    expect(parseRank(undefined)).toBe('watched');
  });

  it('labels periods', () => {
    expect(periodLabel('all')).toBe('All time');
    expect(periodLabel('2023')).toBe('2023');
  });
});

describe('statsHref', () => {
  it('keeps the plain page plain and leaves defaults out', () => {
    expect(statsHref('ann', {})).toBe('/@ann/stats');
    expect(statsHref('ann', { period: 'all', rank: 'watched' })).toBe('/@ann/stats');
  });

  it('carries what is not the default', () => {
    expect(statsHref('ann', { period: '2024' })).toBe('/@ann/stats?period=2024');
    expect(statsHref('ann', { period: '2024', kind: 'film', rank: 'rating' })).toBe(
      '/@ann/stats?period=2024&kind=film&rank=rating',
    );
    expect(statsHref('ann', { kind: 'anime' })).toBe('/@ann/stats?kind=anime');
  });
});

describe('time', () => {
  it('shortens minutes into a figure', () => {
    expect(formatHours(0)).toBe('0 min');
    expect(formatHours(45)).toBe('45 min');
    expect(formatHours(60)).toBe('1 h');
    expect(formatHours(90)).toBe('1.5 h');
    expect(formatHours(750)).toBe('12.5 h');
    expect(formatHours(5_999)).toBe('100 h');
    expect(formatHours(12_700)).toBe('212 h');
    expect(formatHours(600_000)).toBe('10,000 h');
  });

  it('says it in words for assistive technology', () => {
    expect(spokenDuration(1)).toBe('1 minute');
    expect(spokenDuration(45)).toBe('45 minutes');
    expect(spokenDuration(60)).toBe('1 hour');
    expect(spokenDuration(125)).toBe('2 hours 5 minutes');
  });

  it('names months and years', () => {
    expect(pointLabel('2025-03')).toBe('Mar');
    expect(pointLabel('2025-12')).toBe('Dec');
    expect(pointLabel('2025')).toBe('2025');
    expect(pointName('2025-03')).toBe('March 2025');
    expect(pointName('2025')).toBe('2025');
  });
});

describe('charts', () => {
  it('scales to the largest and keeps small values visible', () => {
    expect(barPercents([0, 5, 10])).toEqual([0, 50, 100]);
    expect(barPercents([1, 1000])).toEqual([3, 100]);
    expect(barPercents([0, 0])).toEqual([0, 0]);
    expect(barPercents([])).toEqual([]);
  });

  it('thins out labels', () => {
    expect(labelEvery(12)).toBe(1);
    expect(labelEvery(13)).toBe(2);
    expect(labelEvery(40)).toBe(4);
    expect(labelEvery(0)).toBe(1);
  });

  it('describes a chart in words, leaving out the empty points', () => {
    const points = [
      { at: '2025-01', titles: 2, parts: 0, minutes: 200 },
      { at: '2025-02', titles: 0, parts: 0, minutes: 0 },
      { at: '2025-03', titles: 1, parts: 0, minutes: 90 },
    ];
    expect(
      chartSummary(
        points,
        (point) => point.titles,
        (value) => plural(value, 'viewing'),
      ),
    ).toBe('January 2025: 2 viewings, March 2025: 1 viewing');
    expect(
      chartSummary(
        [],
        (point) => point.titles,
        (value) => String(value),
      ),
    ).toBe('Nothing in this period');
  });
});

describe('links from the lists', () => {
  it('sends genres and formats to the browse page', () => {
    expect(entryHref('genres', { slug: 'sci-fi', domain: null })).toBe('/browse?genre=sci-fi');
    expect(entryHref('formats', { slug: 'anime', domain: null })).toBe('/browse?genre=anime');
  });

  it('sends people to their pages, artists under /artist', () => {
    expect(entryHref('directors', { slug: 'a-b', domain: 'screen' })).toBe('/person/a-b');
    expect(entryHref('artists', { slug: 'band', domain: 'music' })).toBe('/artist/band');
    expect(entryHref('actors', { slug: 'x', domain: null })).toBe('/person/x');
  });

  it('has nowhere to send an entry without a slug', () => {
    expect(entryHref('genres', { slug: null, domain: null })).toBeNull();
  });
});

describe('small things', () => {
  it('shortens decades for the foot of a column', () => {
    expect(decadeLabel('1970s')).toBe('’70s');
    expect(decadeLabel('2010s')).toBe('’10s');
    expect(decadeLabel('Unknown')).toBe('Unknown');
  });

  it('shows averages', () => {
    expect(formatAverage(4)).toBe('4');
    expect(formatAverage(3.5)).toBe('3.5');
    expect(formatAverage(3.46)).toBe('3.5');
  });

  it('pluralises with a separator', () => {
    expect(plural(1, 'film')).toBe('1 film');
    expect(plural(0, 'film')).toBe('0 films');
    expect(plural(1200, 'episode')).toBe('1,200 episodes');
    expect(plural(2, 'series', 'series')).toBe('2 series');
  });

  it('knows when there is nothing to show', () => {
    const empty = {
      overview: { works: 0, viewings: 0, episodes: 0 },
    } as unknown as Stats;
    expect(isEmptyStats(empty)).toBe(true);
    expect(
      isEmptyStats({ overview: { works: 0, viewings: 0, episodes: 3 } } as unknown as Stats),
    ).toBe(false);
    expect(
      isEmptyStats({ overview: { works: 2, viewings: 2, episodes: 0 } } as unknown as Stats),
    ).toBe(false);
  });
});
