import type {
  ExploreKind,
  ExploreLists,
  ExploreReviews,
  ExploreWork,
  ExploreWorks,
  MediaSummary,
  Page,
  WorkSection,
} from '@rewatch/contracts';
import Link from 'next/link';
import { Suspense, cache, type ReactNode } from 'react';
import { MediaCard } from '@/components/media/media-card';
import { ListResults, ReviewResults } from '@/components/search/results';
import { apiServer } from '@/lib/api/server';
import { SHELF, ratingLine } from '@/lib/discovery';
import { friendsLine } from '@/lib/search';
import { NextArrow, StarGlyph } from '@/components/ui/icons';

const LIMIT = 12;

function Bone({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-md bg-surface-2 ${className}`} />;
}

function ShelfFrame({
  id,
  title,
  hint,
  seeAll,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  seeAll?: string | null;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-14 first:mt-10">
      <div className="mb-5 flex items-baseline justify-between gap-4">
        <div className="min-w-0">
          <h2 id={id} className="font-display text-2xl sm:text-3xl">
            {title}
          </h2>
          {hint ? <p className="mt-1 text-sm text-muted">{hint}</p> : null}
        </div>
        {seeAll ? (
          <Link href={seeAll} className="shrink-0 text-sm font-medium text-muted hover:text-fg">
            See all <NextArrow />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A row of cards that scrolls sideways on a phone. */
function Rail({ children, label }: { children: ReactNode; label: string }) {
  return (
    <ul
      aria-label={label}
      className="-mx-5 flex snap-x gap-4 overflow-x-auto px-5 pb-3 sm:-mx-8 sm:gap-5 sm:px-8 md:mx-0 md:px-0"
    >
      {children}
    </ul>
  );
}

function RailItem({ work, shelf }: { work: ExploreWork; shelf: WorkSection }) {
  const rating = ratingLine(work.ratingAverage, work.ratingCount);
  const square = work.media.kind === 'album' || work.media.kind === 'track';
  return (
    <li className={`w-36 shrink-0 snap-start sm:w-40 ${square ? '' : ''}`}>
      <MediaCard media={work.media} uniform />
      {shelf === 'following' && work.friends ? (
        <p className="mt-1 line-clamp-2 text-xs text-muted">{friendsLine(work.friends)}</p>
      ) : rating ? (
        <p className="mt-1 inline-flex items-center gap-1 text-xs text-subtle">
          <StarGlyph className="size-3 text-star" />
          {rating}
        </p>
      ) : null}
    </li>
  );
}

function ShelfSkeleton({ title }: { title: string }) {
  return (
    <section aria-busy="true" aria-label={`${title}, loading`} className="mt-14 first:mt-10">
      <Bone className="h-8 w-64" />
      <div className="mt-6 flex gap-5 overflow-hidden">
        {Array.from({ length: 6 }, (_, index) => (
          <Bone key={index} className="aspect-[2/3] w-36 shrink-0 sm:w-40" />
        ))}
      </div>
    </section>
  );
}

/** One shelf's works, read once per request however many parts of the page ask for it. */
const getShelf = cache((section: WorkSection, kind: ExploreKind | undefined) => {
  const query = new URLSearchParams({ limit: String(LIMIT) });
  if (kind) query.set('kind', kind);
  return apiServer<ExploreWorks>(`/explore/${section}?${query}`).catch(() => null);
});

/**
 * One shelf of works: fetched on its own, so a slow one never holds the page back. While
 * the site is `quiet` (nobody has rated or logged anything) an empty shelf is left out
 * rather than saying so.
 */
async function WorkShelf({
  section,
  kind,
  quiet,
}: {
  section: WorkSection;
  kind?: ExploreKind;
  quiet: boolean;
}) {
  const copy = SHELF[section];
  const result = await getShelf(section, kind);
  if (!result || (result.items.length === 0 && (copy.empty === null || quiet))) return null;
  const seeAll = copy.all
    ? `/browse?${new URLSearchParams({
        sort: copy.all.sort,
        ...(kind && kind !== 'anime' ? { kind } : {}),
        ...(kind === 'anime' ? { genre: 'anime' } : {}),
      })}`
    : null;
  return (
    <ShelfFrame id={`shelf-${section}`} title={copy.title} hint={copy.hint} seeAll={seeAll}>
      {result.items.length === 0 ? (
        <p className="text-muted">{copy.empty}</p>
      ) : (
        <Rail label={copy.title}>
          {result.items.map((work) => (
            <RailItem key={work.media.id} work={work} shelf={section} />
          ))}
        </Rail>
      )}
    </ShelfFrame>
  );
}

/** What is in the catalog, newest first: something to open before there is any activity to rank. */
async function CatalogShelf({ kind }: { kind?: ExploreKind }) {
  const query = new URLSearchParams({ limit: String(LIMIT), sort: 'newest' });
  if (kind === 'anime') query.set('genre', 'anime');
  else if (kind) query.set('kind', kind);
  const result = await apiServer<Page<MediaSummary>>(`/media?${query}`).catch(() => null);
  if (!result || result.items.length === 0) return null;
  const seeAll = `/browse?${new URLSearchParams({
    ...(kind && kind !== 'anime' ? { kind } : {}),
    ...(kind === 'anime' ? { genre: 'anime' } : {}),
  })}`;
  return (
    <ShelfFrame
      id="shelf-catalog"
      title="Start with these"
      hint="Nobody has rated or logged anything yet, so here is what the catalog holds. Rate something and the other shelves will fill up."
      seeAll={seeAll}
    >
      <Rail label="In the catalog">
        {result.items.map((media) => (
          <li key={media.id} className="w-36 shrink-0 snap-start sm:w-40">
            <MediaCard media={media} uniform />
          </li>
        ))}
      </Rail>
    </ShelfFrame>
  );
}

async function ListShelf() {
  const result = await apiServer<ExploreLists>(`/explore/lists?limit=6`).catch(() => null);
  if (!result || result.items.length === 0) return null;
  return (
    <ShelfFrame
      id="shelf-lists"
      title="Popular lists"
      hint="Collections people have made, the most liked first."
    >
      <ListResults lists={result.items} />
    </ShelfFrame>
  );
}

async function ReviewShelf({ kind }: { kind?: ExploreKind }) {
  const query = new URLSearchParams({ limit: '6' });
  if (kind) query.set('kind', kind);
  const result = await apiServer<ExploreReviews>(`/explore/reviews?${query}`).catch(() => null);
  if (!result || result.items.length === 0) return null;
  return (
    <ShelfFrame
      id="shelf-reviews"
      title="Popular reviews"
      hint="The month’s most liked, with no spoilers."
    >
      <ReviewResults reviews={result.items} q="" />
    </ShelfFrame>
  );
}

/** The shelves of Explore, each streamed in on its own. */
export async function Shelves({ kind, signedIn }: { kind?: ExploreKind; signedIn: boolean }) {
  // With no ratings or logs there is nothing to trend, so the catalog itself leads the page.
  const [trending, popular] = await Promise.all([
    getShelf('trending', kind),
    getShelf('popular', kind),
  ]);
  const quiet = [trending, popular].every((shelf) => !shelf || shelf.items.length === 0);
  const works: WorkSection[] = [
    ...(quiet ? [] : (['trending'] as const)),
    ...(signedIn ? (['following'] as const) : []),
    'new',
    ...(quiet ? [] : (['popular'] as const)),
    'acclaimed',
    'gems',
  ];
  return (
    <>
      {quiet ? (
        <Suspense fallback={<ShelfSkeleton title="Start with these" />}>
          <CatalogShelf kind={kind} />
        </Suspense>
      ) : null}
      {works.map((section) => (
        <Suspense
          key={`${section}:${kind ?? ''}`}
          fallback={<ShelfSkeleton title={SHELF[section].title} />}
        >
          <WorkShelf section={section} kind={kind} quiet={quiet} />
        </Suspense>
      ))}
      <Suspense fallback={<ShelfSkeleton title="Popular lists" />}>
        <ListShelf />
      </Suspense>
      <Suspense fallback={<ShelfSkeleton title="Popular reviews" />}>
        <ReviewShelf kind={kind} />
      </Suspense>
    </>
  );
}
