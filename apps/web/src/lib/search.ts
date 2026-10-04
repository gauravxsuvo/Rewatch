import type {
  CatalogRequest,
  CatalogProvider,
  SearchType,
  SluggedKind,
  UserSummary,
} from '@rewatch/contracts';
import { SEARCH_QUERY_MAX, SEARCH_QUERY_MIN, SEARCH_TYPES } from '@rewatch/contracts';

export type SearchTab = 'all' | SearchType;

export const SEARCH_TAB_LABEL: Record<SearchTab, string> = {
  all: 'All',
  works: 'Films, series & music',
  people: 'People',
  members: 'Members',
  lists: 'Lists',
  reviews: 'Reviews',
};

/** Short names for the places results come from. */
export const PROVIDER_LABEL: Record<CatalogProvider, string> = {
  tmdb: 'TMDB',
  anilist: 'AniList',
  musicbrainz: 'MusicBrainz',
  fixture: 'Offline catalog',
};

export const WORK_KIND_CHIPS: Array<{ kind: SluggedKind | undefined; label: string }> = [
  { kind: undefined, label: 'Any kind' },
  { kind: 'film', label: 'Films' },
  { kind: 'series', label: 'Series' },
  { kind: 'album', label: 'Albums' },
  { kind: 'track', label: 'Songs' },
];

/** A search box's text as the search takes it: whitespace tidied, cut at the limit. */
export function cleanQuery(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, SEARCH_QUERY_MAX);
}

/** Long enough to search, and with something in it that is a word. */
export function isSearchable(query: string): boolean {
  return query.length >= SEARCH_QUERY_MIN && /[\p{L}\p{N}]/u.test(query);
}

export function parseTab(value: string | undefined): SearchTab {
  return (SEARCH_TYPES as readonly string[]).includes(value ?? '') ? (value as SearchType) : 'all';
}

export function searchHref(options: {
  q: string;
  tab?: SearchTab;
  kind?: SluggedKind;
  cursor?: string | null;
}): string {
  const query = new URLSearchParams({ q: options.q });
  if (options.tab && options.tab !== 'all') query.set('type', options.tab);
  if (options.kind) query.set('kind', options.kind);
  if (options.cursor) query.set('cursor', options.cursor);
  return `/search?${query}`;
}

// ── Highlighting ─────────────────────────────────────────────────────────────

const SPELLED_OUT: Record<string, string> = {
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ł: 'l',
  ı: 'i',
};

/** Lowercase, accents removed: the API's alphabet (see the API's `fold`). */
export function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[øæœßđðþłı]/g, (letter) => SPELLED_OUT[letter] ?? letter);
}

export interface Segment {
  text: string;
  match: boolean;
}

const isWordChar = (char: string | undefined) => !!char && /[\p{L}\p{N}]/u.test(char);

/**
 * Cuts `text` into pieces, marking where it starts a word the query typed (accents
 * and case ignored): what the search matched, shown in bold. Plain text in, plain
 * text out; the caller renders it.
 */
export function highlight(text: string, query: string): Segment[] {
  const words = [
    ...new Set(
      fold(query)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean),
    ),
  ];
  if (words.length === 0 || text === '') return [{ text, match: false }];

  // The folded text, and for every character of it the character of `text` it came from.
  const pieces = Array.from(text);
  let folded = '';
  const origin: number[] = [];
  pieces.forEach((piece, index) => {
    const part = fold(piece);
    for (let i = 0; i < part.length; i++) origin.push(index);
    folded += part;
  });

  const marked = new Array<boolean>(pieces.length).fill(false);
  for (const word of words) {
    let from = 0;
    for (;;) {
      const at = folded.indexOf(word, from);
      if (at === -1) break;
      from = at + 1;
      if (isWordChar(folded[at - 1])) continue; // only where a word starts
      for (let i = at; i < at + word.length; i++) marked[origin[i]!] = true;
    }
  }

  const segments: Segment[] = [];
  pieces.forEach((piece, index) => {
    const last = segments.at(-1);
    if (last && last.match === marked[index]) last.text += piece;
    else segments.push({ text: piece, match: marked[index]! });
  });
  return segments;
}

// ── Other sources ────────────────────────────────────────────────────────────

/** What to tell the person about a request to add a work. */
export function requestMessage(request: CatalogRequest): string {
  switch (request.status) {
    case 'queued':
      return 'Adding it… this usually takes a few seconds.';
    case 'ready':
      return 'Added.';
    case 'failed':
      return request.reason === 'not_found'
        ? 'The source no longer has this one.'
        : 'It could not be added right now. Try again later.';
  }
}

/** "Ann, Bob and 3 others" for the people behind a shelf entry. */
export function friendsLine(friends: { count: number; sample: UserSummary[] }): string {
  const names = friends.sample.map((user) => user.displayName ?? user.username);
  const others = friends.count - names.length;
  if (names.length === 0) return `${friends.count} you follow`;
  if (others <= 0) {
    return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  }
  return `${names.join(', ')} and ${others} ${others === 1 ? 'other' : 'others'}`;
}
