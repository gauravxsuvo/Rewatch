import {
  SEARCH_TYPES,
  SEARCH_WINDOW,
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
import type { DbExecutor } from '../../db/client';
import { decodeCursor, encodeCursor } from '../../lib/cursor';
import { fileUrl } from '../../lib/storage';
import type { Viewer } from '../auth/types';
import type { ListsService } from '../lists/service';
import type { FactsFilter } from '../media/repository';
import type { MediaService } from '../media/service';
import { toPersonSummary } from '../people/service';
import type { SocialService } from '../social/service';
import { parseSearch, snippetAround, type SearchTerms } from './query';
import {
  searchRepository as repo,
  type PageWindow,
  type PeopleScope,
  type ReviewHitRow,
} from './repository';
import type { SearchPage, SearchService } from './types';

export interface SearchDeps {
  db: DbExecutor;
  media: MediaService;
  lists: ListsService;
  social: SocialService;
}

/** Offset cursors: relevance has no stable keyset, so a page is a window into the best matches. */
function windowOf(page: SearchPage): PageWindow {
  const offset = page.cursor
    ? decodeCursor(page.cursor, ['o'], (c) => {
        if (typeof c.o !== 'number' || !Number.isInteger(c.o) || c.o < 0 || c.o >= SEARCH_WINDOW) {
          throw new Error('o');
        }
        return c.o;
      })
    : 0;
  // Never read past the window; the last page simply has no next cursor.
  return { offset, limit: Math.max(1, Math.min(page.limit, SEARCH_WINDOW - offset)) };
}

function pageOf<Row, Item>(
  rows: Row[],
  window: PageWindow,
  present: (rows: Row[]) => Promise<Item[]> | Item[],
): Promise<Page<Item>> | Page<Item> {
  const hasMore = rows.length > window.limit;
  const kept = hasMore ? rows.slice(0, window.limit) : rows;
  const nextOffset = window.offset + window.limit;
  const nextCursor = hasMore && nextOffset < SEARCH_WINDOW ? encodeCursor({ o: nextOffset }) : null;
  const items = present(kept);
  return items instanceof Promise
    ? items.then((resolved) => ({ items: resolved, nextCursor }))
    : { items, nextCursor };
}

const EMPTY: Page<never> = { items: [], nextCursor: null };

/** The shortest word that searches the text of reviews. */
const REVIEW_WORD_MIN = 2;

/** The reviews of search and Explore, as cards: author, work, rating and a snippet around the words. */
export async function presentReviewHits(
  deps: { media: MediaService; social: SocialService },
  rows: ReviewHitRow[],
  words: readonly string[],
): Promise<ReviewHit[]> {
  const [authors, works] = await Promise.all([
    deps.social.summariesByIds([...new Set(rows.map((row) => row.user_id))]),
    deps.media.summariesByIds([...new Set(rows.map((row) => row.media_id))]),
  ]);
  const workById = new Map(works.map((work) => [work.id, work]));
  return rows.flatMap((row) => {
    const author = authors.get(row.user_id);
    const work = workById.get(row.media_id);
    if (!author || !work) return [];
    return [
      {
        id: row.id,
        author,
        media: work,
        rating: row.rating,
        snippet: snippetAround(row.body, words),
        likeCount: row.like_count,
        publishedAt: row.published_at,
      },
    ];
  });
}

export function createSearchService({ db, media, lists, social }: SearchDeps): SearchService {
  async function worksOf(
    viewer: Viewer | null,
    terms: SearchTerms,
    window: PageWindow,
    kind?: SluggedKind,
    facts: FactsFilter = {},
  ): Promise<Page<MediaSummary>> {
    const rows = await repo.works(db, terms, { kind, ...facts }, window);
    return pageOf(rows, window, (kept) => media.present(kept));
  }

  async function songsOf(
    terms: SearchTerms,
    window: PageWindow,
    facts: FactsFilter = {},
  ): Promise<Page<MediaSummary>> {
    const rows = await repo.works(db, terms, { kind: 'track', ...facts }, window);
    return pageOf(rows, window, (kept) => media.present(kept));
  }

  async function peopleOf(
    terms: SearchTerms,
    scope: PeopleScope,
    window: PageWindow,
  ): Promise<Page<PersonSummary>> {
    const rows = await repo.people(db, terms, scope, window);
    return pageOf(rows, window, (kept) => kept.map(toPersonSummary));
  }

  async function membersOf(
    viewer: Viewer | null,
    terms: SearchTerms,
    window: PageWindow,
  ): Promise<Page<MemberHit>> {
    const rows = await repo.members(db, terms, viewer?.userId ?? null, window);
    return pageOf(rows, window, (kept) =>
      kept.map((row) => ({
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: fileUrl(row.avatar_key),
        isPrivate: row.is_private,
        followers: row.followers,
      })),
    );
  }

  async function listsOf(
    viewer: Viewer | null,
    terms: SearchTerms,
    window: PageWindow,
  ): Promise<Page<List>> {
    const ids = await repo.lists(db, terms, viewer?.userId ?? null, window);
    return pageOf(ids, window, async (kept) => {
      const found = await lists.byIds(viewer, kept);
      // A list that went private between the two steps simply drops out.
      return kept.flatMap((id) => (found.has(id) ? [found.get(id)!] : []));
    });
  }

  async function reviewsOf(
    viewer: Viewer | null,
    terms: SearchTerms,
    window: PageWindow,
  ): Promise<Page<ReviewHit>> {
    // Review text is long and a single letter starts a word in nearly every review: that would
    // rank the whole table to show nothing useful. Reviews are searched from a word of two letters.
    if (!terms.words.some((word) => word.length >= REVIEW_WORD_MIN)) return EMPTY;
    const rows = await repo.reviews(db, terms, viewer?.userId ?? null, window);
    return pageOf(rows, window, (kept) => presentReviewHits({ media, social }, kept, terms.words));
  }

  return {
    async all(viewer, query) {
      const terms = parseSearch(query.q);
      const wanted = new Set<SearchType>(query.types ?? SEARCH_TYPES);
      const result: SearchResult = {
        query: query.q,
        works: [],
        songs: [],
        artists: [],
        people: [],
        members: [],
        lists: [],
        reviews: [],
        more: {
          works: false,
          songs: false,
          artists: false,
          people: false,
          members: false,
          lists: false,
          reviews: false,
        },
      };
      if (!terms) return result;
      const window: PageWindow = { offset: 0, limit: query.limit };
      const facts: FactsFilter = {
        language: query.language,
        rated: query.rated,
        explicit: query.explicit,
      };
      const [works, songs, artists, people, members, listPage, reviews] = await Promise.all([
        wanted.has('works') ? worksOf(viewer, terms, window, query.kind, facts) : EMPTY,
        wanted.has('songs') ? songsOf(terms, window, facts) : EMPTY,
        wanted.has('artists') ? peopleOf(terms, 'artists', window) : EMPTY,
        wanted.has('people') ? peopleOf(terms, 'crew', window) : EMPTY,
        wanted.has('members') ? membersOf(viewer, terms, window) : EMPTY,
        wanted.has('lists') ? listsOf(viewer, terms, window) : EMPTY,
        wanted.has('reviews') ? reviewsOf(viewer, terms, window) : EMPTY,
      ]);
      result.works = works.items;
      result.songs = songs.items;
      result.artists = artists.items;
      result.people = people.items;
      result.members = members.items;
      result.lists = listPage.items;
      result.reviews = reviews.items;
      result.more = {
        works: works.nextCursor !== null,
        songs: songs.nextCursor !== null,
        artists: artists.nextCursor !== null,
        people: people.nextCursor !== null,
        members: members.nextCursor !== null,
        lists: listPage.nextCursor !== null,
        reviews: reviews.nextCursor !== null,
      };
      return result;
    },

    async works(viewer, q, page, kind, facts) {
      const terms = parseSearch(q);
      return terms ? worksOf(viewer, terms, windowOf(page), kind, facts) : EMPTY;
    },
    async songs(_viewer, q, page, facts) {
      const terms = parseSearch(q);
      return terms ? songsOf(terms, windowOf(page), facts) : EMPTY;
    },
    async artists(_viewer, q, page) {
      const terms = parseSearch(q);
      return terms ? peopleOf(terms, 'artists', windowOf(page)) : EMPTY;
    },
    async people(_viewer, q, page) {
      const terms = parseSearch(q);
      return terms ? peopleOf(terms, 'crew', windowOf(page)) : EMPTY;
    },
    async members(viewer, q, page) {
      const terms = parseSearch(q);
      return terms ? membersOf(viewer, terms, windowOf(page)) : EMPTY;
    },
    async lists(viewer, q, page) {
      const terms = parseSearch(q);
      return terms ? listsOf(viewer, terms, windowOf(page)) : EMPTY;
    },
    async reviews(viewer, q, page) {
      const terms = parseSearch(q);
      return terms ? reviewsOf(viewer, terms, windowOf(page)) : EMPTY;
    },
  };
}
