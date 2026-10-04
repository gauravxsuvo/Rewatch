import {
  STATS_CATEGORIES,
  STATS_RANKS,
  type Stats,
  type StatsCategory,
  type StatsEntry,
  type StatsPoint,
  type StatsRank,
} from '@rewatch/contracts';
import { personHref, profileHref } from '@/lib/media';

/**
 * Pure helpers for the statistics page (labels, bar scaling, links), kept apart
 * from the components so the rules are unit-tested.
 */

export const CATEGORY_LABEL: Record<StatsCategory, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
  album: 'Albums',
};

/** `all`, or a four-digit year, from a query string; anything else is all time. */
export function parsePeriod(value: string | undefined): string {
  return value && /^\d{4}$/.test(value) && Number(value) >= 1900 && Number(value) <= 2100
    ? value
    : 'all';
}

export function parseCategory(value: string | undefined): StatsCategory | undefined {
  return STATS_CATEGORIES.find((category) => category === value);
}

export function parseRank(value: string | undefined): StatsRank {
  return STATS_RANKS.find((rank) => rank === value) ?? 'watched';
}

export const periodLabel = (period: string) => (period === 'all' ? 'All time' : period);

/** The address of a statistics view; defaults are left out so the plain page keeps a plain address. */
export function statsHref(
  username: string,
  view: { period?: string; kind?: StatsCategory; rank?: StatsRank },
): string {
  const query = new URLSearchParams();
  if (view.period && view.period !== 'all') query.set('period', view.period);
  if (view.kind) query.set('kind', view.kind);
  if (view.rank && view.rank !== 'watched') query.set('rank', view.rank);
  const base = profileHref(username, 'stats');
  return query.size > 0 ? `${base}?${query}` : base;
}

/** "45 min", "12.5 h", "212 h": time watched, short enough for a figure. */
export function formatHours(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  if (hours < 100) return `${Number(hours.toFixed(1))} h`;
  return `${Math.round(hours).toLocaleString('en')} h`;
}

/** "12 hours 30 minutes", for assistive technology. */
export function spokenDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const part = (value: number, unit: string) => `${value} ${unit}${value === 1 ? '' : 's'}`;
  if (hours === 0) return part(rest, 'minute');
  return rest === 0 ? part(hours, 'hour') : `${part(hours, 'hour')} ${part(rest, 'minute')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** `2025-03` → "Mar"; `2025` → "2025". */
export function pointLabel(at: string): string {
  return at.length === 7 ? (MONTHS[Number(at.slice(5)) - 1] ?? at) : at;
}

/** `2025-03` → "March 2025"; `2025` → "2025". */
export function pointName(at: string): string {
  return at.length === 7 ? `${MONTH_NAMES[Number(at.slice(5)) - 1] ?? at} ${at.slice(0, 4)}` : at;
}

/** Bar heights or widths (0–100) scaled to the largest value; a value above zero is always visible. */
export function barPercents(values: readonly number[], floor = 3): number[] {
  const largest = Math.max(0, ...values);
  return values.map((value) =>
    value <= 0 || largest === 0 ? 0 : Math.max(floor, Math.round((value / largest) * 100)),
  );
}

/** Which of `count` labels to show so that at most about `limit` do: the first, then every nth. */
export function labelEvery(count: number, limit = 12): number {
  return Math.max(1, Math.ceil(count / limit));
}

/** What a chart says to someone who cannot see it. */
export function chartSummary(
  points: readonly StatsPoint[],
  pick: (point: StatsPoint) => number,
  describe: (value: number) => string,
): string {
  const shown = points.filter((point) => pick(point) > 0);
  if (shown.length === 0) return 'Nothing in this period';
  return shown.map((point) => `${pointName(point.at)}: ${describe(pick(point))}`).join(', ');
}

/** Where a genre, format or person leads. */
export function entryHref(
  list: 'genres' | 'formats' | 'directors' | 'creators' | 'actors' | 'artists',
  entry: Pick<StatsEntry, 'slug' | 'domain'>,
): string | null {
  if (!entry.slug) return null;
  if (list === 'genres' || list === 'formats') {
    return `/browse?genre=${encodeURIComponent(entry.slug)}`;
  }
  return personHref({ slug: entry.slug, domain: entry.domain ?? 'screen' });
}

export const LIST_TITLES = {
  genres: 'Genres',
  formats: 'Formats',
  directors: 'Directors',
  creators: 'Creators',
  actors: 'Actors',
  artists: 'Artists',
} as const;

/** "1970s" → "’70s", for the foot of a column. */
export function decadeLabel(label: string): string {
  return /^\d{4}s$/.test(label) ? `’${label.slice(2)}` : label;
}

/** True when there is nothing to show for the chosen period and kind. */
export const isEmptyStats = (stats: Stats) =>
  stats.overview.works === 0 && stats.overview.viewings === 0 && stats.overview.episodes === 0;

/** "4.5" for an average out of five; whole numbers stay whole. */
export function formatAverage(average: number): string {
  return Number.isInteger(average) ? String(average) : average.toFixed(1);
}

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
