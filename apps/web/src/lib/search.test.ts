import { describe, expect, it } from 'vitest';
import {
  artistLabel,
  CANDIDATE_GROUP_LABEL,
  CANDIDATE_GROUPS,
  candidateGroup,
  canLookUp,
  cleanQuery,
  friendsLine,
  fold,
  highlight,
  isSearchable,
  LOOKUP_CHIPS,
  lookupHint,
  matchUnlistedPages,
  parseTab,
  requestMessage,
  SEARCH_TAB_LABEL,
  SEARCH_TABS,
  searchHref,
  startingScope,
  WORK_KIND_CHIPS,
} from './search';

describe('the wider catalog', () => {
  it('can be asked for songs and artists as well as films, series and albums', () => {
    expect(LOOKUP_CHIPS.map((chip) => chip.scope)).toEqual([
      'all',
      'film',
      'series',
      'album',
      'song',
      'artist',
    ]);
    expect(LOOKUP_CHIPS.find((chip) => chip.scope === 'song')?.label).toBe('Songs');
    expect(LOOKUP_CHIPS.find((chip) => chip.scope === 'artist')?.label).toBe('Artists');
  });

  it('lists a song and an artist’s record apart from an album found by its title', () => {
    expect(candidateGroup({ kind: 'album', match: 'title' })).toBe('album');
    expect(candidateGroup({ kind: 'album', match: 'song' })).toBe('song');
    expect(candidateGroup({ kind: 'album', match: 'artist' })).toBe('artist');
    expect(candidateGroup({ kind: 'film', match: 'title' })).toBe('film');
    expect(candidateGroup({ kind: 'series', match: 'title' })).toBe('series');
    // Every group has a name, and a chip goes with every group but "everything".
    for (const group of CANDIDATE_GROUPS) {
      expect(CANDIDATE_GROUP_LABEL[group]).toBeTruthy();
      expect(LOOKUP_CHIPS.some((chip) => chip.scope === group)).toBe(true);
    }
  });

  it('starts on the scope that fits the tab and kind the person was looking at', () => {
    expect(startingScope('songs', undefined)).toBe('song');
    expect(startingScope('artists', undefined)).toBe('artist');
    expect(startingScope('works', 'album')).toBe('album');
    expect(startingScope('works', 'film')).toBe('film');
    expect(startingScope('works', 'series')).toBe('series');
    expect(startingScope('works', undefined)).toBeUndefined();
    expect(startingScope('all', undefined)).toBeUndefined();
  });

  it('says what adding a song or an artist’s record does, in short plain sentences', () => {
    expect(lookupHint('song')).toMatch(/comes with the album or single it is on/);
    expect(lookupHint('song')).toMatch(/artist/);
    expect(lookupHint('artist')).toMatch(/albums of artists/);
    expect(lookupHint('film')).toBe(lookupHint('all'));
    for (const chip of LOOKUP_CHIPS) expect(lookupHint(chip.scope)).not.toMatch(/—|–/);
  });
});

describe('the search box', () => {
  it('tidies and cuts the text', () => {
    expect(cleanQuery('  dark   knight ')).toBe('dark knight');
    expect(cleanQuery(undefined)).toBe('');
    expect(cleanQuery('x'.repeat(300))).toHaveLength(100);
  });

  it('takes a single letter or digit, but not nothing, spaces or only punctuation', () => {
    expect(isSearchable('a')).toBe(true);
    expect(isSearchable('9')).toBe(true);
    expect(isSearchable('千')).toBe(true);
    expect(isSearchable('')).toBe(false);
    expect(isSearchable(cleanQuery('    '))).toBe(false);
    expect(isSearchable('!!')).toBe(false);
    expect(isSearchable('!')).toBe(false);
    expect(isSearchable('ab')).toBe(true);
    expect(isSearchable(cleanQuery('9 '))).toBe(true);
    expect(isSearchable('9 !')).toBe(true);
  });

  it('asks the outside sources about a word, not a single letter', () => {
    expect(canLookUp('a')).toBe(false);
    expect(canLookUp('')).toBe(false);
    expect(canLookUp('!!')).toBe(false);
    expect(canLookUp('ab')).toBe(true);
    expect(canLookUp('9 !')).toBe(true);
  });

  it('knows the tabs and falls back to all', () => {
    expect(parseTab('members')).toBe('members');
    expect(parseTab('reviews')).toBe('reviews');
    expect(parseTab('songs')).toBe('songs');
    expect(parseTab('artists')).toBe('artists');
    expect(parseTab('nope')).toBe('all');
    expect(parseTab(undefined)).toBe('all');
  });

  it('has a label for every tab, with songs and artists of their own', () => {
    expect(SEARCH_TABS[0]).toBe('all');
    expect(SEARCH_TABS).toEqual(expect.arrayContaining(['works', 'songs', 'artists', 'people']));
    for (const tab of SEARCH_TABS) expect(SEARCH_TAB_LABEL[tab]).toBeTruthy();
    expect(SEARCH_TAB_LABEL.songs).toBe('Songs');
    expect(SEARCH_TAB_LABEL.artists).toBe('Artists');
    // The people of films and series are told apart from the people of music.
    expect(SEARCH_TAB_LABEL.people).toBe('Cast & crew');
  });

  it('leaves songs out of the kinds of the works tab: they have their own', () => {
    expect(WORK_KIND_CHIPS.map((chip) => chip.kind)).toEqual([
      undefined,
      'film',
      'series',
      'album',
    ]);
  });

  it('calls a person in the artists tab an artist, and a group a band', () => {
    expect(artistLabel({ kind: 'person' })).toBe('Artist');
    expect(artistLabel({ kind: 'group' })).toBe('Band');
  });

  it('keeps the songs tab in a link', () => {
    expect(searchHref({ q: 'tum hi ho', tab: 'songs' })).toBe('/search?q=tum+hi+ho&type=songs');
    expect(searchHref({ q: 'arijit', tab: 'artists' })).toBe('/search?q=arijit&type=artists');
  });

  it('builds links that keep the query, the tab, the kind and the page', () => {
    expect(searchHref({ q: 'dune' })).toBe('/search?q=dune');
    expect(searchHref({ q: 'a b&c', tab: 'works', kind: 'film', cursor: 'xyz' })).toBe(
      '/search?q=a+b%26c&type=works&kind=film&cursor=xyz',
    );
    expect(searchHref({ q: 'dune', tab: 'all' })).toBe('/search?q=dune');
  });
});

describe('pages found only by searching', () => {
  const hrefs = (query: string) => matchUnlistedPages(query).map((page) => page.href);

  it('leads a search for the brand to its page', () => {
    for (const query of [
      'brand',
      'Brand',
      'brand kit',
      'logo',
      'logos',
      'rewatch logo',
      'brand colours',
    ]) {
      expect(hrefs(query), query).toEqual(['/brand']);
    }
    expect(hrefs('press kit')).toEqual(['/brand']);
    expect(hrefs('the brand')).toEqual(['/brand']);
    // A word started is enough from four letters.
    expect(hrefs('bran')).toEqual(['/brand']);
    expect(hrefs('identi')).toEqual(['/brand']);
  });

  it('does not hijack a search for something else', () => {
    // Too short to be a word started, or not asking for the page by name.
    for (const query of [
      'bra',
      'lo',
      'kit',
      'guidelines',
      'fonts',
      'media',
      'brazil',
      'logan',
      'rewatch',
    ]) {
      expect(hrefs(query), query).toEqual([]);
    }
    // Words that are not the page's own.
    expect(hrefs('brand new day')).toEqual([]);
    expect(hrefs('')).toEqual([]);
    expect(hrefs('!!')).toEqual([]);
  });

  it('is not linked from anywhere a visitor browses', async () => {
    const { PUBLIC_PAGES, LEGAL_PAGES } = await import('./site');
    const { navItems } = await import('./navigation');
    const listed = [
      ...PUBLIC_PAGES,
      ...LEGAL_PAGES.map((page) => page.href),
      ...navItems(null).map((item) => item.href),
      ...navItems({ username: 'ada', role: 'user' }).map((item) => item.href),
    ];
    expect(listed).not.toContain('/brand');
  });
});

describe('highlight', () => {
  const marked = (text: string, query: string) =>
    highlight(text, query)
      .filter((segment) => segment.match)
      .map((segment) => segment.text);

  it('marks where the title starts a word the query typed', () => {
    expect(marked('The Dark Knight Rises', 'dark kni')).toEqual(['Dark', 'Kni']);
    expect(marked('The Dark Knight Rises', 'th')).toEqual(['Th']);
  });

  it('ignores case and accents, and keeps the original letters', () => {
    expect(marked('Amélie', 'AMELIE')).toEqual(['Amélie']);
    expect(marked('Ørsted and Straße', 'orsted strasse')).toEqual(['Ørsted', 'Straße']);
  });

  it('marks only the start of a word, not the middle', () => {
    expect(marked('Interstellar', 'stell')).toEqual([]);
    expect(marked('Spider-Man: Across', 'man')).toEqual(['Man']);
  });

  it('returns the text whole when there is nothing to mark', () => {
    expect(highlight('Plain', '')).toEqual([{ text: 'Plain', match: false }]);
    expect(highlight('Plain', 'zzz')).toEqual([{ text: 'Plain', match: false }]);
    expect(highlight('', 'abc')).toEqual([{ text: '', match: false }]);
  });

  it('rebuilds the original text from its pieces', () => {
    for (const [text, query] of [
      ['The Dark Knight', 'dark'],
      ['Ørsted — Straße ñandú', 'strasse nandu'],
      ['a a a', 'a'],
    ] as const) {
      expect(
        highlight(text, query)
          .map((segment) => segment.text)
          .join(''),
      ).toBe(text);
    }
  });

  it('is safe with query syntax characters', () => {
    expect(marked('a (b) c', '(b')).toEqual(['b']);
    expect(highlight('x', '\\')).toEqual([{ text: 'x', match: false }]);
  });
});

describe('fold', () => {
  it('matches the API’s alphabet', () => {
    expect(fold('Ørsted Straße Œuvre Łódź')).toBe('orsted strasse oeuvre lodz');
  });
});

describe('requests to add a work', () => {
  it('says how it is going', () => {
    expect(requestMessage({ id: 'x', status: 'queued', address: null, reason: null })).toMatch(
      /Adding/,
    );
    expect(
      requestMessage({
        id: 'x',
        status: 'ready',
        address: { kind: 'film', slug: 'a', path: [] },
        reason: null,
      }),
    ).toBe('Added.');
    expect(
      requestMessage({ id: 'x', status: 'failed', address: null, reason: 'not_found' }),
    ).toMatch(/no longer has/);
    expect(requestMessage({ id: 'x', status: 'failed', address: null, reason: 'timeout' })).toMatch(
      /Try again/,
    );
  });
});

describe('friendsLine', () => {
  const user = (name: string) => ({ id: name, username: name, displayName: null, avatarUrl: null });
  it('names the people and counts the rest', () => {
    expect(friendsLine({ count: 1, sample: [user('ann')] })).toBe('ann');
    expect(friendsLine({ count: 2, sample: [user('ann'), user('bob')] })).toBe('ann and bob');
    expect(friendsLine({ count: 3, sample: [user('ann'), user('bob'), user('cy')] })).toBe(
      'ann, bob and cy',
    );
    expect(friendsLine({ count: 5, sample: [user('ann'), user('bob'), user('cy')] })).toBe(
      'ann, bob, cy and 2 others',
    );
    expect(friendsLine({ count: 4, sample: [user('ann'), user('bob'), user('cy')] })).toBe(
      'ann, bob, cy and 1 other',
    );
    expect(friendsLine({ count: 3, sample: [] })).toBe('3 you follow');
  });
});
