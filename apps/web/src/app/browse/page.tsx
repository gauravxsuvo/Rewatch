import {
  MEDIA_SORTS,
  SLUGGED_KINDS,
  type GenreList,
  type MediaSort,
  type MediaSummary,
  type Page,
  type SluggedKind,
} from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { MediaCard, MediaGrid } from '@/components/media/media-card';
import { single } from '@/components/media/media-route';
import { FilterChips } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { cn } from '@/lib/cn';
import { DECADES, decadeLabel, SORT_LABEL } from '@/lib/discovery';
import { cleanQuery, searchHref } from '@/lib/search';

export const metadata: Metadata = {
  title: 'Browse',
  description: 'Films, series, anime and albums on Rewatch, by genre, decade and popularity.',
};

const TABS: Array<{ kind: SluggedKind | undefined; label: string }> = [
  { kind: undefined, label: 'Everything' },
  { kind: 'film', label: 'Films' },
  { kind: 'series', label: 'Series' },
  { kind: 'album', label: 'Albums' },
];

interface Filters {
  kind?: string;
  genre?: string;
  sort?: MediaSort;
  decade?: number;
  cursor?: string;
}

function href(filters: Filters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const string = query.toString();
  return string ? `/browse?${string}` : '/browse';
}

export default async function BrowsePage({ searchParams }: PageProps<'/browse'>) {
  const params = await searchParams;
  const rawKind = single(params.kind);
  const kind = (SLUGGED_KINDS as readonly string[]).includes(rawKind ?? '')
    ? (rawKind as SluggedKind)
    : undefined;

  // Searching moved to the search page (old links keep working).
  const q = cleanQuery(single(params.q));
  if (q) redirect(searchHref({ q, tab: 'works', kind }));

  const rawGenre = single(params.genre);
  const genre = rawGenre && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(rawGenre) ? rawGenre : undefined;
  const rawSort = single(params.sort);
  const sort = (MEDIA_SORTS as readonly string[]).includes(rawSort ?? '')
    ? (rawSort as MediaSort)
    : undefined;
  const rawDecade = Number(single(params.decade));
  const decade = (DECADES as readonly number[]).includes(rawDecade) ? rawDecade : undefined;
  const cursor = single(params.cursor);

  const query = new URLSearchParams({ limit: '30' });
  if (kind) query.set('kind', kind);
  if (genre) query.set('genre', genre);
  if (sort) query.set('sort', sort);
  if (decade) query.set('decade', String(decade));
  if (cursor) query.set('cursor', cursor);

  const [page, genres] = await Promise.all([
    apiServer<Page<MediaSummary>>(`/media?${query}`).catch(() => null),
    apiServer<GenreList>(`/genres${kind ? `?kind=${kind}` : ''}`),
  ]);
  const activeGenre = genres.items.find((g) => g.slug === genre);
  const square = kind === 'album' || kind === 'track';
  const here = (changes: Partial<Filters>) =>
    href({ kind, genre, sort, decade, ...changes, cursor: undefined });

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-display text-4xl sm:text-5xl">
            {activeGenre ? activeGenre.name : 'Browse'}
          </h1>
          <p className="mt-3 text-muted">
            Films, series, anime and albums
            {decade ? ` from the ${decadeLabel(decade)}` : ''} —{' '}
            {sort ? SORT_LABEL[sort].toLowerCase() : 'newest first'}.
          </p>
        </div>
        <form action="/search" role="search" className="flex w-full gap-2 md:w-80">
          <input type="hidden" name="type" value="works" />
          {kind ? <input type="hidden" name="kind" value={kind} /> : null}
          <label htmlFor="browse-q" className="sr-only">
            Search titles
          </label>
          <input
            id="browse-q"
            name="q"
            type="search"
            placeholder="Search titles…"
            maxLength={100}
            className="h-10 w-full rounded-full bg-surface px-4 text-sm ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </form>
      </div>

      <nav aria-label="Kind" className="mt-10 flex gap-6 overflow-x-auto border-b border-line">
        {TABS.map((tab) => {
          const current = tab.kind === kind;
          return (
            <Link
              key={tab.label}
              href={href({ kind: tab.kind, sort, decade })}
              aria-current={current ? 'page' : undefined}
              className={cn(
                '-mb-px shrink-0 border-b-2 pb-3 text-sm font-medium transition-colors',
                current ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg',
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-6 flex flex-col gap-3">
        <FilterChips
          scrollable
          label="Order"
          chips={MEDIA_SORTS.map((value) => ({
            label: SORT_LABEL[value],
            href: here({ sort: value === 'newest' ? undefined : value }),
            active: (sort ?? 'newest') === value,
          }))}
        />
        <FilterChips
          scrollable
          label="Decade"
          chips={[
            {
              label: 'Any decade',
              href: here({ decade: undefined }),
              active: decade === undefined,
            },
            ...DECADES.map((value) => ({
              label: decadeLabel(value),
              href: here({ decade: value }),
              active: decade === value,
            })),
          ]}
        />
      </div>

      <ul aria-label="Genres" className="mt-6 flex flex-wrap gap-2">
        {genres.items.map((item) => {
          const current = item.slug === genre;
          return (
            <li key={item.slug}>
              <Link
                href={here({ genre: current ? undefined : item.slug })}
                aria-current={current ? 'true' : undefined}
                className={cn(
                  'inline-flex h-8 items-center rounded-full px-3.5 text-sm transition-colors',
                  current
                    ? 'bg-fg text-bg'
                    : item.type === 'format'
                      ? 'font-medium text-fg ring-1 ring-inset ring-line-strong hover:bg-surface-2'
                      : 'text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong',
                )}
              >
                {item.name}
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="mt-10">
        {!page ? (
          <p className="text-muted">The catalog is unavailable right now. Try again in a moment.</p>
        ) : page.items.length === 0 ? (
          <div className="rounded-2xl px-6 py-16 text-center ring-1 ring-inset ring-line">
            <p className="font-display text-2xl">Nothing here yet.</p>
            <p className="mt-2 text-muted">
              Try another genre, decade or kind
              {sort === 'rating' ? ' (top rated needs three ratings)' : ''}.
            </p>
          </div>
        ) : (
          <MediaGrid shape={square ? 'square' : 'poster'}>
            {page.items.map((item) => (
              <MediaCard key={item.id} media={item} uniform={!kind} />
            ))}
          </MediaGrid>
        )}
        {page?.nextCursor ? (
          <div className="mt-12">
            <Link
              href={href({ kind, genre, sort, decade, cursor: page.nextCursor })}
              className="text-sm font-medium text-muted hover:text-fg"
            >
              More →
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}
