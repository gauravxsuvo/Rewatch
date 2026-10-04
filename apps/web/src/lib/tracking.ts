import type { DiaryEntry, MediaState, TrackStatus } from '@rewatch/contracts';

/**
 * Pure helpers for tracking UI (rating widget, labels, diary grouping), kept
 * apart from components so the rules are unit-tested.
 */

/** Ratings are stored 10–100; the UI counts half-stars 0–10. */
export const MAX_HALVES = 10;

export function ratingToHalves(rating: number | null): number {
  return rating === null ? 0 : Math.min(Math.max(Math.round(rating / 10), 0), MAX_HALVES);
}

/** 0 half-stars means "no rating". */
export function halvesToRating(halves: number): number | null {
  return halves <= 0 ? null : Math.min(Math.round(halves), MAX_HALVES) * 10;
}

/** "4.5", "3", or "" when unrated. */
export function formatStars(rating: number | null): string {
  if (rating === null) return '';
  const stars = rating / 20;
  return Number.isInteger(stars) ? String(stars) : stars.toFixed(1);
}

/** "4.5 stars", "1 star", "Not rated" (for assistive technology). */
export function ratingLabel(rating: number | null): string {
  if (rating === null) return 'Not rated';
  const stars = formatStars(rating);
  return `${stars} ${stars === '1' ? 'star' : 'stars'}`;
}

/** Which star (0–4) a half-star index lands on, and whether it is the left half. */
export function halfFromPointer(offsetX: number, width: number): number {
  if (width <= 0) return 0;
  const ratio = Math.min(Math.max(offsetX / width, 0), 1);
  return Math.min(Math.max(Math.ceil(ratio * MAX_HALVES), 1), MAX_HALVES);
}

/**
 * What a key does to the rating widget: the new half-star count (0 = clear),
 * or undefined when the key is not the widget's. Digits are whole stars.
 */
export function halvesAfterKey(key: string, halves: number): number | undefined {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return Math.min(halves + 1, MAX_HALVES);
    case 'ArrowLeft':
    case 'ArrowDown':
      return Math.max(halves - 1, 0);
    case 'Home':
    case 'Backspace':
    case 'Delete':
    case '0':
      return 0;
    case 'End':
      return MAX_HALVES;
    default:
      return /^[1-5]$/.test(key) ? Number(key) * 2 : undefined;
  }
}

/** How a work's `completed` status reads: "Watched" / "Listened". */
export function completedLabel(verb: MediaState['verb']): string {
  return verb === 'listen' ? 'Listened' : 'Watched';
}

export function statusLabel(status: TrackStatus | null, verb: MediaState['verb']): string {
  switch (status) {
    case 'completed':
      return completedLabel(verb);
    case 'in_progress':
      return verb === 'listen' ? 'Listening' : 'Watching';
    case 'paused':
      return 'On hold';
    case 'dropped':
      return 'Dropped';
    default:
      return 'Not started';
  }
}

/** "3 of 10 episodes". */
export function progressLabel(progress: { completed: number; total: number }): string {
  return `${progress.completed} of ${progress.total} episode${progress.total === 1 ? '' : 's'}`;
}

export function percent(completed: number, total: number): number {
  return total > 0 ? Math.min(Math.round((completed / total) * 100), 100) : 0;
}

/** Today's date in the user's own time zone, as the diary expects (YYYY-MM-DD). */
export function localDate(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Bar heights (0–100) for a rating histogram, scaled to its tallest bucket. */
export function histogramHeights(histogram: number[]): number[] {
  const tallest = Math.max(0, ...histogram);
  return histogram.map((count) => (tallest === 0 ? 0 : Math.round((count / tallest) * 100)));
}

const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

/** "2026-10-03" → "October 2026". Dates are calendar dates, so UTC keeps server and client equal. */
export function formatMonth(date: string): string {
  return month.format(new Date(`${date}T00:00:00Z`));
}

export function formatDay(date: string): { day: string; weekday: string } {
  const at = new Date(`${date}T00:00:00Z`);
  return { day: day.format(at), weekday: weekday.format(at) };
}

export function formatCalendarDate(date: string): string {
  return fullDate.format(new Date(`${date}T00:00:00Z`));
}

/** Diary entries (already newest first) under month headings. */
export function groupByMonth(
  entries: DiaryEntry[],
): Array<{ key: string; label: string; entries: DiaryEntry[] }> {
  const groups: Array<{ key: string; label: string; entries: DiaryEntry[] }> = [];
  for (const entry of entries) {
    const key = entry.consumedOn.slice(0, 7);
    const last = groups.at(-1);
    if (last?.key === key) last.entries.push(entry);
    else groups.push({ key, label: formatMonth(entry.consumedOn), entries: [entry] });
  }
  return groups;
}

/** Years from now back to `since`, for the diary's year filter. */
export function yearsBack(since: number, now: Date = new Date()): number[] {
  const years: number[] = [];
  for (let year = now.getFullYear(); year >= since; year -= 1) years.push(year);
  return years;
}
