import { describe, expect, it } from 'vitest';
import { formatDate, formatRelative } from './format';

describe('formatRelative', () => {
  const now = Date.parse('2026-10-03T12:00:00Z');
  it.each([
    ['2026-10-03T11:59:30Z', 'just now'],
    ['2026-10-03T11:55:00Z', '5 minutes ago'],
    ['2026-10-03T09:00:00Z', '3 hours ago'],
    ['2026-10-02T12:00:00Z', 'yesterday'],
    ['2026-09-19T12:00:00Z', '2 weeks ago'],
    ['2026-11-03T12:00:00Z', 'next month'],
  ])('%s → %s', (iso, expected) => {
    expect(formatRelative(iso, now)).toBe(expected);
  });
});

describe('formatDate', () => {
  it('formats in UTC', () => {
    expect(formatDate('2026-11-12T23:30:00Z')).toBe('12 November 2026');
  });
});
