import type { DiaryEntry } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  completedLabel,
  formatCalendarDate,
  formatDay,
  formatMonth,
  formatStars,
  groupByMonth,
  halfFromPointer,
  halvesAfterKey,
  halvesToRating,
  histogramHeights,
  localDate,
  percent,
  progressLabel,
  ratingLabel,
  ratingToHalves,
  statusLabel,
  yearsBack,
} from './tracking';

describe('rating conversion', () => {
  it('maps stored ratings to half-stars and back', () => {
    expect(ratingToHalves(null)).toBe(0);
    expect(ratingToHalves(10)).toBe(1);
    expect(ratingToHalves(70)).toBe(7);
    expect(ratingToHalves(100)).toBe(10);
    for (let halves = 1; halves <= 10; halves += 1) {
      expect(ratingToHalves(halvesToRating(halves))).toBe(halves);
    }
    expect(halvesToRating(0)).toBeNull();
    expect(halvesToRating(-3)).toBeNull();
    expect(halvesToRating(99)).toBe(100);
  });

  it('formats stars for people and for screen readers', () => {
    expect(formatStars(null)).toBe('');
    expect(formatStars(100)).toBe('5');
    expect(formatStars(90)).toBe('4.5');
    expect(formatStars(10)).toBe('0.5');
    expect(ratingLabel(null)).toBe('Not rated');
    expect(ratingLabel(20)).toBe('1 star');
    expect(ratingLabel(70)).toBe('3.5 stars');
  });
});

describe('halfFromPointer', () => {
  it('turns a pointer position into a half-star count', () => {
    expect(halfFromPointer(0, 100)).toBe(1);
    expect(halfFromPointer(5, 100)).toBe(1);
    expect(halfFromPointer(15, 100)).toBe(2);
    expect(halfFromPointer(50, 100)).toBe(5);
    expect(halfFromPointer(51, 100)).toBe(6);
    expect(halfFromPointer(100, 100)).toBe(10);
  });

  it('clamps outside the widget and survives a zero width', () => {
    expect(halfFromPointer(-20, 100)).toBe(1);
    expect(halfFromPointer(400, 100)).toBe(10);
    expect(halfFromPointer(10, 0)).toBe(0);
  });
});

describe('halvesAfterKey', () => {
  it('steps by half a star and stops at the ends', () => {
    expect(halvesAfterKey('ArrowRight', 3)).toBe(4);
    expect(halvesAfterKey('ArrowUp', 10)).toBe(10);
    expect(halvesAfterKey('ArrowLeft', 3)).toBe(2);
    expect(halvesAfterKey('ArrowDown', 0)).toBe(0);
  });

  it('jumps with Home, End and digits, and clears with 0, Backspace or Delete', () => {
    expect(halvesAfterKey('End', 2)).toBe(10);
    expect(halvesAfterKey('Home', 8)).toBe(0);
    expect(halvesAfterKey('0', 8)).toBe(0);
    expect(halvesAfterKey('Backspace', 8)).toBe(0);
    expect(halvesAfterKey('Delete', 8)).toBe(0);
    expect(halvesAfterKey('4', 1)).toBe(8);
    expect(halvesAfterKey('5', 1)).toBe(10);
  });

  it('leaves other keys alone', () => {
    for (const key of ['6', '9', 'a', 'Tab', 'Enter', ' ', 'Escape']) {
      expect(halvesAfterKey(key, 4), key).toBeUndefined();
    }
  });
});

describe('labels', () => {
  it('words the status by verb', () => {
    expect(completedLabel('watch')).toBe('Watched');
    expect(completedLabel('listen')).toBe('Listened');
    expect(statusLabel('completed', 'listen')).toBe('Listened');
    expect(statusLabel('in_progress', 'watch')).toBe('Watching');
    expect(statusLabel('in_progress', 'listen')).toBe('Listening');
    expect(statusLabel('paused', 'watch')).toBe('On hold');
    expect(statusLabel('dropped', 'watch')).toBe('Dropped');
    expect(statusLabel(null, 'watch')).toBe('Not started');
  });

  it('describes progress', () => {
    expect(progressLabel({ completed: 3, total: 10 })).toBe('3 of 10 episodes');
    expect(progressLabel({ completed: 0, total: 1 })).toBe('0 of 1 episode');
    expect(percent(3, 12)).toBe(25);
    expect(percent(0, 0)).toBe(0);
    expect(percent(13, 12)).toBe(100);
  });
});

describe('dates', () => {
  it('formats the local calendar date, not the UTC one', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDate(new Date(2026, 11, 31, 0, 1))).toBe('2026-12-31');
  });

  it('formats calendar dates without time-zone drift', () => {
    expect(formatMonth('2026-10-03')).toBe('October 2026');
    expect(formatDay('2026-10-03')).toEqual({ day: '3', weekday: 'Sat' });
    expect(formatCalendarDate('2026-03-01')).toBe('1 March 2026');
  });

  it('lists years back to a starting year', () => {
    expect(yearsBack(2024, new Date(2026, 5, 1))).toEqual([2026, 2025, 2024]);
    expect(yearsBack(2030, new Date(2026, 5, 1))).toEqual([]);
  });
});

describe('groupByMonth', () => {
  const entry = (consumedOn: string): DiaryEntry =>
    ({ id: consumedOn, consumedOn }) as unknown as DiaryEntry;

  it('keeps order and starts a group when the month changes', () => {
    const groups = groupByMonth([
      entry('2026-10-30'),
      entry('2026-10-02'),
      entry('2026-09-15'),
      entry('2025-10-01'),
    ]);
    expect(groups.map((g) => [g.key, g.label, g.entries.length])).toEqual([
      ['2026-10', 'October 2026', 2],
      ['2026-09', 'September 2026', 1],
      ['2025-10', 'October 2025', 1],
    ]);
    expect(groupByMonth([])).toEqual([]);
  });
});

describe('histogramHeights', () => {
  it('scales to the tallest bucket', () => {
    expect(histogramHeights([0, 2, 4, 1])).toEqual([0, 50, 100, 25]);
    expect(histogramHeights([0, 0, 0])).toEqual([0, 0, 0]);
    expect(histogramHeights([])).toEqual([]);
  });
});
