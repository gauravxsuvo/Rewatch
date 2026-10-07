import type {
  CatalogRequest,
  LookupScope,
  PersonSummary,
  ProviderCandidate,
  SearchType,
  SluggedKind,
  UserSummary,
} from '@rewatch/contracts';
import {
  LOOKUP_QUERY_MIN,
  SEARCH_QUERY_MAX,
  SEARCH_QUERY_MIN,
  SEARCH_TYPES,
} from '@rewatch/contracts';

import { factParams, type Facts } from './facts';

export type SearchTab = 'all' | SearchType;

export const SEARCH_TAB_LABEL: Record<SearchTab, string> = {
  all: 'All',
  works: 'Films, series & albums',
  songs: 'Songs',
  artists: 'Artists',
  people: 'Cast & crew',
  members: 'Members',
  lists: 'Lists',
  reviews: 'Reviews',
};

/** The tabs, in the order of the page: all, then each kind of result. */
export const SEARCH_TABS: readonly SearchTab[] = ['all', ...SEARCH_TYPES];

/** Songs have a tab of their own, so the kinds of the works tab stop at albums. */
export const WORK_KIND_CHIPS: Array<{ kind: SluggedKind | undefined; label: string }> = [
  { kind: undefined, label: 'Any kind' },
  { kind: 'film', label: 'Films' },
  { kind: 'series', label: 'Series' },
  { kind: 'album', label: 'Albums' },
];

/**
 * What a person in the artists tab is called: a singer, songwriter or performer, or a band.
 * The same person can also be cast, so this goes by the tab, not by the person's main field.
 */
export function artistLabel(person: Pick<PersonSummary, 'kind'>): string {
  return person.kind === 'group' ? 'Band' : 'Artist';
}

/** A search box's text as the search takes it: whitespace tidied, cut at the limit. */
export function cleanQuery(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, SEARCH_QUERY_MAX);
}

/** Worth searching: something is typed, and it holds a letter or a digit (one is enough). */
export function isSearchable(query: string): boolean {
  return query.length >= SEARCH_QUERY_MIN && /[\p{L}\p{N}]/u.test(query);
}

/** Worth asking the outside sources: they are asked about a word, not a single letter. */
export function canLookUp(query: string): boolean {
  return query.length >= LOOKUP_QUERY_MIN && isSearchable(query);
}

export function parseTab(value: string | undefined): SearchTab {
  return (SEARCH_TYPES as readonly string[]).includes(value ?? '') ? (value as SearchType) : 'all';
}

export function searchHref(
  options: {
    q: string;
    tab?: SearchTab;
    kind?: SluggedKind;
    cursor?: string | null;
  } & Facts,
): string {
  const query = new URLSearchParams({ q: options.q });
  if (options.tab && options.tab !== 'all') query.set('type', options.tab);
  if (options.kind) query.set('kind', options.kind);
  for (const [key, value] of Object.entries(factParams(options))) query.set(key, value);
  if (options.cursor) query.set('cursor', options.cursor);
  return `/search?${query}`;
}

// ── The wider catalog ───────────────────────────────────────────────────────

/** What the wider catalog can be asked for: everything at once, a kind of work, songs or artists. */
export type LookupChoice = LookupScope | 'all';

export const LOOKUP_CHIPS: ReadonlyArray<{ scope: LookupChoice; label: string }> = [
  { scope: 'all', label: 'Everything' },
  { scope: 'film', label: 'Films' },
  { scope: 'series', label: 'Series & anime' },
  { scope: 'album', label: 'Albums' },
  { scope: 'song', label: 'Songs' },
  { scope: 'artist', label: 'Artists' },
];

/** The groups of a list that holds everything, in the order they are shown. */
export const CANDIDATE_GROUPS: readonly LookupScope[] = [
  'film',
  'series',
  'album',
  'song',
  'artist',
];

export const CANDIDATE_GROUP_LABEL: Record<LookupScope, string> = {
  film: 'Films',
  series: 'Series & anime',
  album: 'Albums',
  song: 'Songs',
  artist: 'Albums by artists',
};

/**
 * Where a candidate is listed. A song and an artist's record are both albums once added, so how it
 * was found tells them apart from an album found by its title.
 */
export function candidateGroup(candidate: Pick<ProviderCandidate, 'kind' | 'match'>): LookupScope {
  if (candidate.match === 'song') return 'song';
  if (candidate.match === 'artist') return 'artist';
  return candidate.kind;
}

/** What the panel says about adding, where a song or an artist's record is not what it seems. */
export function lookupHint(scope: LookupChoice): string {
  if (scope === 'song') {
    return 'A song comes with the album or single it is on, which opens once it is added. Put the artist in your search to find the right one.';
  }
  if (scope === 'artist')
    return 'The albums of artists with this name. Add one and it opens as soon as it is ready.';
  return 'Add a title to Rewatch and it opens as soon as it is ready.';
}

/** The scope the wider catalog starts on, from the tab of the search page and the kind chosen on it. */
export function startingScope(
  tab: SearchTab,
  kind: SluggedKind | undefined,
): LookupScope | undefined {
  if (tab === 'songs') return 'song';
  if (tab === 'artists') return 'artist';
  return kind === 'film' || kind === 'series' || kind === 'album' ? kind : undefined;
}

// ── Pages found only by searching ───────────────────────────────────────────

/**
 * A page that nothing links to (not the navigation, not the footer, not the sitemap) but that
 * a search for it leads to. Typing one of `names` (or the start of one, four letters in) is
 * enough; `also` are words that may come along ("brand kit", "rewatch logo").
 */
export interface UnlistedPage {
  href: string;
  title: string;
  detail: string;
  names: readonly string[];
  also: readonly string[];
}

export const UNLISTED_PAGES: readonly UnlistedPage[] = [
  {
    href: '/brand',
    title: 'Rewatch brand kit',
    detail: 'The logo, colours, type and voice, with files to download.',
    names: ['brand', 'branding', 'logo', 'logos', 'identity', 'press'],
    also: [
      'kit',
      'guide',
      'guides',
      'guidelines',
      'colour',
      'colours',
      'color',
      'colors',
      'font',
      'fonts',
      'typography',
      'asset',
      'assets',
      'download',
      'downloads',
      'media',
      'rewatch',
      'the',
      'and',
    ],
  },
];

/** The words of a search, folded. */
const wordsOf = (text: string) =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * The unlisted pages a search is asking for: every word is one of the page's words (or starts
 * one, from four letters), and at least one of them is a name of the page, so "guidelines" alone
 * leads to the community guidelines and not here.
 */
export function matchUnlistedPages(query: string): UnlistedPage[] {
  const typed = wordsOf(query);
  if (typed.length === 0) return [];
  const starts = (word: string, known: string) =>
    word === known || (word.length >= 4 && known.startsWith(word));
  return UNLISTED_PAGES.filter((page) => {
    const everyWordKnown = typed.every((word) =>
      [...page.names, ...page.also].some((known) => starts(word, known)),
    );
    const askedByName = typed.some((word) => page.names.some((known) => starts(word, known)));
    return everyWordKnown && askedByName;
  });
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
