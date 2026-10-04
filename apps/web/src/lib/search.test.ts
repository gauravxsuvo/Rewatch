import { describe, expect, it } from 'vitest';
import {
  cleanQuery,
  friendsLine,
  fold,
  highlight,
  isSearchable,
  parseTab,
  requestMessage,
  searchHref,
} from './search';

describe('the search box', () => {
  it('tidies and cuts the text', () => {
    expect(cleanQuery('  dark   knight ')).toBe('dark knight');
    expect(cleanQuery(undefined)).toBe('');
    expect(cleanQuery('x'.repeat(300))).toHaveLength(100);
  });

  it('needs two characters, one of them a letter or a digit', () => {
    expect(isSearchable('a')).toBe(false);
    expect(isSearchable('')).toBe(false);
    expect(isSearchable('!!')).toBe(false);
    expect(isSearchable('ab')).toBe(true);
    expect(isSearchable('千と')).toBe(true);
    expect(isSearchable(cleanQuery('9 '))).toBe(false);
    expect(isSearchable('9 !')).toBe(true);
  });

  it('knows the tabs and falls back to all', () => {
    expect(parseTab('members')).toBe('members');
    expect(parseTab('reviews')).toBe('reviews');
    expect(parseTab('nope')).toBe('all');
    expect(parseTab(undefined)).toBe('all');
  });

  it('builds links that keep the query, the tab, the kind and the page', () => {
    expect(searchHref({ q: 'dune' })).toBe('/search?q=dune');
    expect(searchHref({ q: 'a b&c', tab: 'works', kind: 'film', cursor: 'xyz' })).toBe(
      '/search?q=a+b%26c&type=works&kind=film&cursor=xyz',
    );
    expect(searchHref({ q: 'dune', tab: 'all' })).toBe('/search?q=dune');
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
