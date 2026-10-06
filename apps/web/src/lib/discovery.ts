import type { ExploreKind, MediaSort, WorkSection } from '@rewatch/contracts';
import { factParams, type Facts } from './facts';

export const EXPLORE_KIND_LABEL: Record<ExploreKind | 'all', string> = {
  all: 'Everything',
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
  album: 'Albums',
};

/** What each shelf is called, what it means, and where "see all" leads. */
export const SHELF: Record<
  WorkSection,
  { title: string; hint: string; empty: string | null; all: { sort: MediaSort } | null }
> = {
  trending: {
    title: 'Trending this week',
    hint: 'What people are logging, rating and reviewing right now.',
    empty: 'Nothing is trending yet. Log something and it starts here.',
    all: { sort: 'popular' },
  },
  following: {
    title: 'Popular with people you follow',
    hint: 'Rated or logged by people you follow in the last month.',
    empty: null,
    all: null,
  },
  new: {
    title: 'New releases',
    hint: 'Out in the last six weeks, the most talked about first.',
    empty: 'No new releases in the catalog yet.',
    all: { sort: 'newest' },
  },
  popular: {
    title: 'Popular',
    hint: 'The most rated, logged, queued and reviewed.',
    empty: 'Nothing has been rated yet.',
    all: { sort: 'popular' },
  },
  acclaimed: {
    title: 'Acclaimed',
    hint: 'The highest rated, with at least three ratings.',
    empty: null,
    all: { sort: 'rating' },
  },
  gems: {
    title: 'Hidden gems',
    hint: 'Loved by the few who have seen them.',
    empty: null,
    all: null,
  },
};

export const SORT_LABEL: Record<MediaSort, string> = {
  newest: 'Newest',
  popular: 'Most popular',
  rating: 'Top rated',
};

/** Decades offered when browsing, newest first. */
export const DECADES = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950] as const;

export function decadeLabel(decade: number): string {
  return `${decade}s`;
}

/** "4.2 · 31 ratings" for a card, or null with no ratings. */
export function ratingLine(average: number | null, count: number): string | null {
  if (average === null || count === 0) return null;
  return `${average.toFixed(1)} · ${count.toLocaleString('en')}`;
}

/** What the Browse page is filtered by (all of it lives in the address). */
export interface BrowseFilters extends Facts {
  kind?: string;
  genre?: string;
  sort?: MediaSort;
  decade?: number;
  cursor?: string;
}

/** The Browse address for a set of filters; unset ones are left out. */
export function browseHref(filters: BrowseFilters): string {
  const { language, rated, explicit, ...rest } = filters;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({
    ...rest,
    ...factParams({ language, rated, explicit }),
  })) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const string = query.toString();
  return string ? `/browse?${string}` : '/browse';
}

export interface GenreGroup {
  title: string;
  items: Array<{ slug: string; name: string }>;
}

const SCREEN_KINDS = new Set(['film', 'series', 'season', 'episode']);

/**
 * The genre list as a few headed groups instead of one long row: formats (animation, EP…) are
 * kept apart from genres, and film and TV apart from music. Where only one of film and TV or
 * music is on offer (a kind is chosen) the headings do not need to say which.
 */
export function genreGroups(
  items: Array<{ slug: string; name: string; type: string; appliesTo: readonly string[] }>,
): GenreGroup[] {
  const screen = (item: (typeof items)[number]) =>
    item.appliesTo.some((kind) => SCREEN_KINDS.has(kind));
  const both = items.some(screen) && items.some((item) => !screen(item));
  const pick = (isScreen: boolean, type: 'format' | 'genre') =>
    items
      .filter(
        (item) => screen(item) === isScreen && (item.type === 'format') === (type === 'format'),
      )
      .map(({ slug, name }) => ({ slug, name }));
  const groups: GenreGroup[] = [
    { title: both ? 'Film & TV format' : 'Format', items: pick(true, 'format') },
    { title: both ? 'Film & TV genre' : 'Genre', items: pick(true, 'genre') },
    { title: 'Release type', items: pick(false, 'format') },
    { title: both ? 'Music genre' : 'Genre', items: pick(false, 'genre') },
  ];
  return groups.filter((group) => group.items.length > 0);
}
