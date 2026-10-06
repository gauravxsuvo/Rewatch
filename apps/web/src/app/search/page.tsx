import {
  SEARCH_TYPES,
  SLUGGED_KINDS,
  type LanguageList,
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
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { single } from '@/components/media/media-route';
import { LanguageMenu, RatingMenu } from '@/components/discovery/fact-filters';
import { OtherSources } from '@/components/search/other-sources';
import {
  ListResults,
  MemberResults,
  PeopleResults,
  ReviewResults,
  WorkResults,
} from '@/components/search/results';
import { UnlistedPageCards } from '@/components/search/unlisted-pages';
import { FilterChips } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { cn } from '@/lib/cn';
import { CloseIcon } from '@/components/ui/icons';
import { factParams, hasFacts, parseFacts, type Facts } from '@/lib/facts';
import {
  canLookUp,
  cleanQuery,
  isSearchable,
  matchUnlistedPages,
  parseTab,
  SEARCH_TAB_LABEL,
  SEARCH_TABS,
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

const ALL_LIMIT = 6;
const PAGE_LIMIT = 24;
/** Fewer works than this in the catalog and the other sources are searched at once. */
const AUTO_BELOW = 6;

type Group = SearchType;
type ResultItem = MediaSummary | PersonSummary | MemberHit | List | ReviewHit;

function SearchForm({
  q,
  tab,
  kind,
  facts,
}: {
  q: string;
  tab: SearchTab;
  kind?: SluggedKind;
  facts: Facts;
}) {
  return (
    <form action="/search" role="search" className="flex w-full max-w-2xl gap-2">
      {tab !== 'all' ? <input type="hidden" name="type" value={tab} /> : null}
      {kind ? <input type="hidden" name="kind" value={kind} /> : null}
      {/* A new search keeps the filters the tab was narrowed by. */}
      {Object.entries(factParams(facts)).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <label htmlFor="search-q" className="sr-only">
        Search Rewatch
      </label>
      <input
        id="search-q"
        name="q"
        type="search"
        defaultValue={q}
        placeholder="Films, series, songs, artists, lists, reviews…"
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
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`h-${group}`} className="mt-12 first:mt-0">
      <div className="mb-5 flex items-baseline justify-between gap-4">
        <h2 id={`h-${group}`} className="font-display text-2xl">
          {SEARCH_TAB_LABEL[group]}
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

/** One group's results, the way that kind of result is shown. */
function GroupResults({ group, items, q }: { group: Group; items: ResultItem[]; q: string }) {
  switch (group) {
    case 'works':
    case 'songs':
      return <WorkResults works={items as MediaSummary[]} />;
    case 'artists':
      return <PeopleResults people={items as PersonSummary[]} q={q} scope="artists" />;
    case 'people':
      return <PeopleResults people={items as PersonSummary[]} q={q} />;
    case 'members':
      return <MemberResults members={items as MemberHit[]} q={q} />;
    case 'lists':
      return <ListResults lists={items as List[]} />;
    case 'reviews':
      return <ReviewResults reviews={items as ReviewHit[]} q={q} />;
  }
}

function NothingFound({ q, filtered }: { q: string; filtered: boolean }) {
  return (
    <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
      <p className="font-display text-2xl">Nothing found for “{q}”.</p>
      <p className="mt-2 text-muted">
        Try a different spelling, or fewer words{filtered ? ', or fewer filters' : ''}.
      </p>
    </div>
  );
}

/**
 * Language and rating for the works and songs tabs, the same menus Browse has. Each choice is a
 * link to this search with that filter changed.
 */
function FactBar({
  q,
  tab,
  kind,
  facts,
  languages,
}: {
  q: string;
  tab: SearchTab;
  kind?: SluggedKind;
  facts: Facts;
  languages: LanguageList['items'];
}) {
  const here = (changes: Partial<Facts>) => searchHref({ q, tab, kind, ...facts, ...changes });
  const songs = tab === 'songs';
  return (
    <div role="group" aria-label="Filters" className="mb-8 flex flex-wrap items-center gap-2">
      <LanguageMenu languages={languages} facts={facts} hrefFor={here} />
      <RatingMenu
        facts={facts}
        ages={!songs && kind !== 'album'}
        lyrics={songs || kind === undefined || kind === 'album'}
        hrefFor={here}
      />
      {hasFacts(facts) ? (
        <Link
          href={searchHref({ q, tab, kind })}
          className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-muted transition-colors hover:text-fg"
        >
          <CloseIcon className="size-4" />
          Clear filters
        </Link>
      ) : null}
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
  // Language, age rating and lyrics narrow the works and songs tabs, and only those.
  const facts: Facts =
    tab === 'works' || tab === 'songs'
      ? parseFacts({
          language: single(params.language),
          rated: single(params.rated),
          explicit: single(params.explicit),
        })
      : {};
  // Songs used to be a kind of the works tab; a link made then lands on the songs tab.
  if (tab === 'works' && kind === 'track')
    redirect(searchHref({ q, tab: 'songs', cursor, ...facts }));
  const viewer = await getViewer().catch(() => null);

  const heading = (
    <div className="flex flex-col gap-5">
      <h1 className="font-display text-4xl sm:text-5xl">{q ? 'Search' : 'Find anything'}</h1>
      <SearchForm q={q} tab={tab} kind={kind} facts={facts} />
    </div>
  );

  if (!isSearchable(q)) {
    return (
      <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
        {heading}
        <p className="mt-8 max-w-xl text-muted">
          Search films, series, anime, albums and songs, the artists and the cast and crew behind
          them, the members of Rewatch, lists and reviews.{' '}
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
  let one: Page<ResultItem> | null = null;
  let failed = false;
  try {
    if (tab === 'all') {
      query.set('limit', String(ALL_LIMIT));
      all = await apiServer<SearchResult>(`/search?${query}`);
    } else {
      query.set('limit', String(PAGE_LIMIT));
      if (kind && tab === 'works') query.set('kind', kind);
      for (const [key, value] of Object.entries(factParams(facts))) query.set(key, value);
      if (cursor) query.set('cursor', cursor);
      one = await apiServer<Page<ResultItem>>(`/search/${tab satisfies SearchType}?${query}`);
    }
  } catch {
    failed = true;
  }

  // The languages to choose from: those of the works the tab searches (a song has its album's).
  const languages =
    tab === 'works' || tab === 'songs'
      ? await apiServer<LanguageList>(
          `/languages${tab === 'songs' ? '?kind=album' : kind && kind !== 'track' ? `?kind=${kind}` : ''}`,
        ).catch((): LanguageList => ({ items: [] }))
      : { items: [] };
  const unlisted = tab === 'all' ? matchUnlistedPages(q) : [];
  const empty = all
    ? SEARCH_TYPES.every((group) => all[group].length === 0)
    : one?.items.length === 0;
  // When the catalog has few works for this search (it only holds what people have added so
  // far), the other sources open by themselves instead of waiting to be asked. Songs count: the
  // sources offer a song as its album.
  const worksShown = all
    ? all.works.length + all.songs.length
    : (tab === 'works' || tab === 'songs') && one && !one.nextCursor && !cursor
      ? one.items.length
      : null;
  // A single letter searches Rewatch, but the outside sources are asked about a word.
  const sources = canLookUp(q) ? (
    <OtherSources
      key={q}
      q={q}
      signedIn={viewer !== null}
      initialKind={
        tab === 'songs' || kind === 'album'
          ? 'album'
          : kind === 'film' || kind === 'series'
            ? kind
            : undefined
      }
      auto={worksShown !== null && worksShown < AUTO_BELOW}
    />
  ) : null;

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      {heading}

      <nav
        aria-label="Results"
        className="mt-8 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-line"
      >
        {SEARCH_TABS.map((value) => (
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
                href: searchHref({ q, tab: 'works', kind: chip.kind, ...facts }),
                active: chip.kind === kind,
              }))}
            />
          </div>
        ) : null}

        {tab === 'works' || tab === 'songs' ? (
          <FactBar q={q} tab={tab} kind={kind} facts={facts} languages={languages.items} />
        ) : null}

        {unlisted.length > 0 ? <UnlistedPageCards pages={unlisted} /> : null}

        {failed ? (
          <p className="text-muted">Search is unavailable right now. Try again in a moment.</p>
        ) : all ? (
          <>
            {empty && unlisted.length === 0 ? <NothingFound q={q} filtered={false} /> : null}
            {SEARCH_TYPES.map((group) =>
              all[group].length > 0 ? (
                <Section key={group} group={group} q={q} more={all.more[group]}>
                  <GroupResults group={group} items={all[group] as ResultItem[]} q={q} />
                </Section>
              ) : null,
            )}
            {sources}
          </>
        ) : one ? (
          <>
            {empty ? <NothingFound q={q} filtered={hasFacts(facts)} /> : null}
            {tab !== 'all' ? <GroupResults group={tab} items={one.items} q={q} /> : null}
            {one.nextCursor ? (
              <div className="mt-12">
                <Link
                  href={searchHref({ q, tab, kind, cursor: one.nextCursor, ...facts })}
                  className="text-sm font-medium text-muted hover:text-fg"
                >
                  More <NextArrow />
                </Link>
              </div>
            ) : null}
            {tab === 'works' || tab === 'songs' ? sources : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
