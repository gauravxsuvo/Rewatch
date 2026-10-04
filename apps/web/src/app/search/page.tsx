import {
  SLUGGED_KINDS,
  type List,
  type MediaSummary,
  type MemberHit,
  type Page,
  type PersonSummary,
  type ReviewHit,
  type SearchResult,
  type SearchType,
  type SluggedKind,
} from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { single } from '@/components/media/media-route';
import { OtherSources } from '@/components/search/other-sources';
import {
  ListResults,
  MemberResults,
  PeopleResults,
  ReviewResults,
  WorkResults,
} from '@/components/search/results';
import { FilterChips } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { cn } from '@/lib/cn';
import {
  cleanQuery,
  isSearchable,
  parseTab,
  SEARCH_TAB_LABEL,
  searchHref,
  WORK_KIND_CHIPS,
  type SearchTab,
} from '@/lib/search';
import { getViewer } from '@/lib/session';
import { NextArrow } from '@/components/ui/icons';

export async function generateMetadata({ searchParams }: PageProps<'/search'>): Promise<Metadata> {
  const q = cleanQuery(single((await searchParams).q));
  // Search results are not content to index.
  return { title: q ? `“${q}”` : 'Search', robots: { index: false, follow: true } };
}

const TABS: SearchTab[] = ['all', 'works', 'people', 'members', 'lists', 'reviews'];
const ALL_LIMIT = 6;
const PAGE_LIMIT = 24;
/** Fewer works than this in the catalog and the other sources are searched at once. */
const AUTO_BELOW = 6;

type Group = Exclude<SearchTab, 'all'>;

const GROUP_TITLE: Record<Group, string> = {
  works: 'Films, series & music',
  people: 'People',
  members: 'Members',
  lists: 'Lists',
  reviews: 'Reviews',
};

function SearchForm({ q, tab, kind }: { q: string; tab: SearchTab; kind?: SluggedKind }) {
  return (
    <form action="/search" role="search" className="flex w-full max-w-2xl gap-2">
      {tab !== 'all' ? <input type="hidden" name="type" value={tab} /> : null}
      {kind ? <input type="hidden" name="kind" value={kind} /> : null}
      <label htmlFor="search-q" className="sr-only">
        Search Rewatch
      </label>
      <input
        id="search-q"
        name="q"
        type="search"
        defaultValue={q}
        placeholder="Films, series, music, people, lists, reviews…"
        maxLength={100}
        autoComplete="off"
        className="h-12 min-w-0 flex-1 rounded-full bg-surface px-5 text-base ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
      <button
        type="submit"
        className="h-12 rounded-full bg-accent px-6 text-sm font-medium text-accent-fg hover:bg-accent-hover"
      >
        Search
      </button>
    </form>
  );
}

function Section({
  group,
  q,
  more,
  children,
}: {
  group: Group;
  q: string;
  more: boolean;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={`h-${group}`} className="mt-12 first:mt-0">
      <div className="mb-5 flex items-baseline justify-between gap-4">
        <h2 id={`h-${group}`} className="font-display text-2xl">
          {GROUP_TITLE[group]}
        </h2>
        {more ? (
          <Link
            href={searchHref({ q, tab: group })}
            className="text-sm font-medium text-muted hover:text-fg"
          >
            See all <NextArrow />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function NothingFound({ q }: { q: string }) {
  return (
    <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
      <p className="font-display text-2xl">Nothing found for “{q}”.</p>
      <p className="mt-2 text-muted">Try a different spelling, or fewer words.</p>
    </div>
  );
}

export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const params = await searchParams;
  const q = cleanQuery(single(params.q));
  const tab = parseTab(single(params.type));
  const rawKind = single(params.kind);
  const kind = (SLUGGED_KINDS as readonly string[]).includes(rawKind ?? '')
    ? (rawKind as SluggedKind)
    : undefined;
  const cursor = single(params.cursor);
  const viewer = await getViewer().catch(() => null);

  const heading = (
    <div className="flex flex-col gap-5">
      <h1 className="font-display text-4xl sm:text-5xl">{q ? 'Search' : 'Find anything'}</h1>
      <SearchForm q={q} tab={tab} kind={kind} />
    </div>
  );

  if (!isSearchable(q)) {
    return (
      <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
        {heading}
        <p className="mt-8 max-w-xl text-muted">
          Search films, series, anime and music, the people who make them, the members of Rewatch,
          lists and reviews. Type at least two letters.{' '}
          <span className="text-subtle">
            Tip: press <kbd className="rounded px-1 ring-1 ring-inset ring-line">/</kbd> anywhere to
            search.
          </span>
        </p>
      </div>
    );
  }

  const query = new URLSearchParams({ q });
  let all: SearchResult | null = null;
  let one: Page<MediaSummary | PersonSummary | MemberHit | List | ReviewHit> | null = null;
  let failed = false;
  try {
    if (tab === 'all') {
      query.set('limit', String(ALL_LIMIT));
      all = await apiServer<SearchResult>(`/search?${query}`);
    } else {
      query.set('limit', String(PAGE_LIMIT));
      if (kind && tab === 'works') query.set('kind', kind);
      if (cursor) query.set('cursor', cursor);
      one = await apiServer<Page<MediaSummary | PersonSummary | MemberHit | List | ReviewHit>>(
        `/search/${tab as SearchType}?${query}`,
      );
    }
  } catch {
    failed = true;
  }

  const groups: Group[] = ['works', 'people', 'members', 'lists', 'reviews'];
  const empty = all ? groups.every((group) => all[group].length === 0) : one?.items.length === 0;
  // When the catalog has few works for this search (it only holds what people have added so
  // far), the other sources open by themselves instead of waiting to be asked.
  const worksShown = all
    ? all.works.length
    : tab === 'works' && one && !one.nextCursor && !cursor
      ? one.items.length
      : null;
  const sources = (
    <OtherSources
      key={q}
      q={q}
      signedIn={viewer !== null}
      initialKind={kind === 'film' || kind === 'series' || kind === 'album' ? kind : undefined}
      auto={worksShown !== null && worksShown < AUTO_BELOW}
    />
  );

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      {heading}

      <nav
        aria-label="Results"
        className="mt-8 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-line"
      >
        {TABS.map((value) => (
          <Link
            key={value}
            href={searchHref({ q, tab: value })}
            aria-current={value === tab ? 'page' : undefined}
            className={cn(
              '-mb-px shrink-0 border-b-2 pb-3 text-sm font-medium transition-colors',
              value === tab
                ? 'border-accent text-fg'
                : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {SEARCH_TAB_LABEL[value]}
          </Link>
        ))}
      </nav>

      <div className="mt-8">
        {tab === 'works' ? (
          <div className="mb-8">
            <FilterChips
              scrollable
              label="Kind"
              chips={WORK_KIND_CHIPS.map((chip) => ({
                label: chip.label,
                href: searchHref({ q, tab: 'works', kind: chip.kind }),
                active: chip.kind === kind,
              }))}
            />
          </div>
        ) : null}

        {failed ? (
          <p className="text-muted">Search is unavailable right now. Try again in a moment.</p>
        ) : all ? (
          <>
            {empty ? <NothingFound q={q} /> : null}
            {all.works.length > 0 ? (
              <Section group="works" q={q} more={all.more.works}>
                <WorkResults works={all.works} />
              </Section>
            ) : null}
            {all.people.length > 0 ? (
              <Section group="people" q={q} more={all.more.people}>
                <PeopleResults people={all.people} q={q} />
              </Section>
            ) : null}
            {all.members.length > 0 ? (
              <Section group="members" q={q} more={all.more.members}>
                <MemberResults members={all.members} q={q} />
              </Section>
            ) : null}
            {all.lists.length > 0 ? (
              <Section group="lists" q={q} more={all.more.lists}>
                <ListResults lists={all.lists} />
              </Section>
            ) : null}
            {all.reviews.length > 0 ? (
              <Section group="reviews" q={q} more={all.more.reviews}>
                <ReviewResults reviews={all.reviews} q={q} />
              </Section>
            ) : null}
            {sources}
          </>
        ) : one ? (
          <>
            {empty ? <NothingFound q={q} /> : null}
            {tab === 'works' ? <WorkResults works={one.items as MediaSummary[]} /> : null}
            {tab === 'people' ? (
              <PeopleResults people={one.items as PersonSummary[]} q={q} />
            ) : null}
            {tab === 'members' ? <MemberResults members={one.items as MemberHit[]} q={q} /> : null}
            {tab === 'lists' ? <ListResults lists={one.items as List[]} /> : null}
            {tab === 'reviews' ? <ReviewResults reviews={one.items as ReviewHit[]} q={q} /> : null}
            {one.nextCursor ? (
              <div className="mt-12">
                <Link
                  href={searchHref({ q, tab, kind, cursor: one.nextCursor })}
                  className="text-sm font-medium text-muted hover:text-fg"
                >
                  More <NextArrow />
                </Link>
              </div>
            ) : null}
            {tab === 'works' ? sources : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
