import {
  MEDIA_SORTS,
  SLUGGED_KINDS,
  type GenreList,
  type LanguageList,
  type MediaSort,
  type MediaSummary,
  type Page,
  type SluggedKind,
} from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { BrowseFilterBar } from '@/components/discovery/browse-filters';
import { MediaCard, MediaGrid } from '@/components/media/media-card';
import { single } from '@/components/media/media-route';
import { GridSkeleton } from '@/components/media/skeletons';
import { NextArrow } from '@/components/ui/icons';
import { apiServer } from '@/lib/api/server';
import { cn } from '@/lib/cn';
import { browseHref, DECADES, decadeLabel, SORT_LABEL, type BrowseFilters } from '@/lib/discovery';
import { factParams, hasFacts, parseFacts } from '@/lib/facts';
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

/** The works for the filters, read behind a skeleton so the page around them appears at once. */
async function Results({ filters }: { filters: BrowseFilters }) {
  const { kind, genre, sort, decade, cursor } = filters;
  const query = new URLSearchParams({ limit: '30' });
  if (kind) query.set('kind', kind);
  if (genre) query.set('genre', genre);
  if (sort) query.set('sort', sort);
  if (decade) query.set('decade', String(decade));
  for (const [key, value] of Object.entries(factParams(filters))) query.set(key, value);
  if (cursor) query.set('cursor', cursor);
  const page = await apiServer<Page<MediaSummary>>(`/media?${query}`).catch(() => null);
  const square = kind === 'album' || kind === 'track';

  if (!page) {
    return (
      <p className="text-muted">The catalog is unavailable right now. Try again in a moment.</p>
    );
  }
  return (
    <>
      {page.items.length === 0 ? (
        <div className="rounded-2xl px-6 py-16 text-center ring-1 ring-inset ring-line">
          <p className="font-display text-2xl">Nothing here yet.</p>
          <p className="mt-2 text-muted">
            Try another genre, decade or kind
            {hasFacts(filters) ? ', or fewer language and rating filters' : ''}
            {sort === 'rating' ? ' (top rated needs three ratings)' : ''}.
          </p>
          <div className="mt-6 flex justify-center">
            <Link
              href={browseHref({ kind })}
              className="text-sm font-medium text-accent underline underline-offset-4"
            >
              Clear filters
            </Link>
          </div>
        </div>
      ) : (
        <MediaGrid shape={square ? 'square' : 'poster'}>
          {page.items.map((item) => (
            <MediaCard key={item.id} media={item} uniform={!kind} />
          ))}
        </MediaGrid>
      )}
      {page.nextCursor ? (
        <div className="mt-12">
          <Link
            href={browseHref({ ...filters, cursor: page.nextCursor })}
            className="text-sm font-medium text-muted hover:text-fg"
          >
            More <NextArrow />
          </Link>
        </div>
      ) : null}
    </>
  );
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
  const facts = parseFacts({
    language: single(params.language),
    rated: single(params.rated),
    explicit: single(params.explicit),
  });
  const filters: BrowseFilters = { kind, genre, sort, decade, ...facts, cursor };

  const [genres, languages] = await Promise.all([
    apiServer<GenreList>(`/genres${kind ? `?kind=${kind}` : ''}`),
    // The filter still works without its list: a failed read leaves the menu with only "Any".
    apiServer<LanguageList>(`/languages${kind ? `?kind=${kind}` : ''}`).catch((): LanguageList => ({
      items: [],
    })),
  ]);
  const activeGenre = genres.items.find((g) => g.slug === genre);

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-display text-4xl sm:text-5xl">
            {activeGenre ? activeGenre.name : 'Browse'}
          </h1>
          <p className="mt-3 text-muted">
            Films, series, anime and albums
            {decade ? ` from the ${decadeLabel(decade)}` : ''},{' '}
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
              href={browseHref({
                kind: tab.kind,
                sort,
                decade,
                language: facts.language,
                // Ratings are for films and series, lyrics for albums: each goes where it can be used.
                rated: tab.kind === 'album' ? undefined : facts.rated,
                explicit:
                  tab.kind === undefined || tab.kind === 'album' ? facts.explicit : undefined,
              })}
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

      <BrowseFilterBar genres={genres.items} languages={languages.items} filters={filters} />

      <div className="mt-10">
        {/* Keyed by the filters, so changing one shows the skeleton again. */}
        <Suspense key={browseHref(filters)} fallback={<GridSkeleton count={12} />}>
          <Results filters={filters} />
        </Suspense>
      </div>
    </div>
  );
}
