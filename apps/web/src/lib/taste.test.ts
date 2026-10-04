import type { TasteProfile, TasteTrait } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  cloudSize,
  componentWord,
  confidenceNote,
  describeTaste,
  favouritesLine,
  joinWords,
  matchHref,
  notReadyMessage,
  partPoints,
  ringDash,
  scoreWord,
  signatureOf,
  strengthWidth,
  tasteHref,
  traitHref,
} from './taste';

const trait = (overrides: Partial<TasteTrait> = {}): TasteTrait => ({
  type: 'genre',
  key: '1',
  label: 'Science Fiction',
  slug: 'science-fiction',
  domain: null,
  imageUrl: null,
  strength: 100,
  works: 5,
  average: 4.5,
  ...overrides,
});

const profile = (traits: Partial<TasteProfile['traits']> = {}, ready = true): TasteProfile => ({
  username: 'ada',
  ready,
  titles: 12,
  rated: 10,
  computedAt: '2026-10-04T10:00:00.000Z',
  mix: [],
  traits: {
    genres: [],
    formats: [],
    decades: [],
    directors: [],
    creators: [],
    actors: [],
    artists: [],
    ...traits,
  },
});

describe('addresses', () => {
  it('lead to the taste and match pages under a profile', () => {
    expect(tasteHref('ada')).toBe('/@ada/taste');
    expect(matchHref('ada')).toBe('/@ada/match');
  });

  it('send a genre or format to Browse and a person to their page, and nothing else anywhere', () => {
    expect(traitHref(trait())).toBe('/browse?genre=science-fiction');
    expect(traitHref(trait({ type: 'format', slug: 'anime' }))).toBe('/browse?genre=anime');
    expect(traitHref(trait({ type: 'director', slug: 'denis-villeneuve', domain: 'screen' }))).toBe(
      '/person/denis-villeneuve',
    );
    expect(traitHref(trait({ type: 'artist', slug: 'miles-davis', domain: 'music' }))).toBe(
      '/artist/miles-davis',
    );
    expect(traitHref(trait({ type: 'decade', slug: null }))).toBeNull();
    expect(traitHref(trait({ type: 'kind', slug: null }))).toBeNull();
    expect(traitHref(trait({ slug: null }))).toBeNull();
  });
});

describe('bars and the cloud', () => {
  it('keeps every bar visible and none past full', () => {
    expect(strengthWidth(100)).toBe(100);
    expect(strengthWidth(250)).toBe(100);
    expect(strengthWidth(1)).toBe(4);
    expect(strengthWidth(37.4)).toBe(37);
  });

  it('sizes the cloud from one to two rem', () => {
    expect(cloudSize(0)).toBe('1.00rem');
    expect(cloudSize(100)).toBe('2.00rem');
    expect(cloudSize(50)).toBe('1.50rem');
    expect(cloudSize(900)).toBe('2.00rem');
    expect(cloudSize(-5)).toBe('1.00rem');
  });

  it('draws a ring that fills with the score', () => {
    const none = ringDash(0, 40);
    const half = ringDash(50, 40);
    const full = ringDash(100, 40);
    expect(none.filled).toBe(0);
    expect(half.filled).toBeCloseTo(Math.PI * 40, 6);
    expect(full.gap).toBeCloseTo(0, 6);
    expect(ringDash(250, 40).filled).toBeCloseTo(full.filled, 6);
    expect(ringDash(-3, 40).filled).toBe(0);
    expect(half.filled + half.gap).toBeCloseTo(2 * Math.PI * 40, 6);
  });
});

describe('words', () => {
  it('joins like a sentence', () => {
    expect(joinWords([])).toBe('');
    expect(joinWords(['a'])).toBe('a');
    expect(joinWords(['a', 'b'])).toBe('a and b');
    expect(joinWords(['a', 'b', 'c'])).toBe('a, b and c');
  });

  it('says what a score means, from the top down', () => {
    expect(scoreWord(100)).toBe('Near-identical taste');
    expect(scoreWord(85)).toBe('Near-identical taste');
    expect(scoreWord(84)).toBe('Very close taste');
    expect(scoreWord(55)).toBe('Similar taste');
    expect(scoreWord(30)).toBe('Some taste in common');
    expect(scoreWord(12)).toBe('Different tastes');
    expect(scoreWord(0)).toBe('Little in common');
  });

  it('says so when a score is an early read, and not when it is solid', () => {
    expect(confidenceNote(0.1)).toMatch(/first impression/i);
    expect(confidenceNote(0.5)).toMatch(/early read/i);
    expect(confidenceNote(0.65)).toBeNull();
    expect(confidenceNote(1)).toBeNull();
  });

  it('describes each part of a match, including when there is nothing to compare or they disagree', () => {
    expect(componentWord('features', 90)).toBe('Almost the same');
    expect(componentWord('features', 60)).toBe('A lot alike');
    expect(componentWord('features', 35)).toBe('Some overlap');
    expect(componentWord('features', 5)).toBe('A little overlap');
    expect(componentWord('features', 0)).toBe('No pattern in common');
    expect(componentWord('loves', 0)).toBe('No favourites in common yet');
    expect(componentWord('ratings', -40)).toBe('You tend to disagree');
    expect(componentWord('ratings', null)).toMatch(/not enough titles/i);
    expect(componentWord('loves', null)).toMatch(/favourites/);
  });

  it('counts favourites in common, saying nothing for none', () => {
    expect(favouritesLine(0)).toBeNull();
    expect(favouritesLine(1)).toBe('1 favourite in common');
    expect(favouritesLine(7)).toBe('7 favourites in common');
  });

  it('tells each side how many more titles a match needs', () => {
    const base = { need: 5, yourTitles: 2, theirTitles: 4 } as const;
    expect(notReadyMessage({ ...base, status: 'you_need_more' })).toMatch(/3 more titles/);
    expect(notReadyMessage({ ...base, status: 'they_need_more' })).toMatch(/1 more title\b/);
    expect(notReadyMessage({ ...base, status: 'they_need_more' })).toMatch(/not .* enough/);
  });
});

describe('describing a taste', () => {
  it('is nothing for a profile that is not ready, or has nothing strong', () => {
    expect(describeTaste(profile({ genres: [trait()] }, false))).toBeNull();
    expect(describeTaste(profile())).toBeNull();
    expect(describeTaste(profile({ genres: [trait({ strength: 20 })] }))).toBeNull();
  });

  it('names the strongest genres, the era and the person who marks it', () => {
    const text = describeTaste(
      profile({
        genres: [
          trait({ label: 'Science Fiction', strength: 100 }),
          trait({ label: 'Thriller', strength: 62 }),
          trait({ label: 'Drama', strength: 55 }),
        ],
        decades: [trait({ type: 'decade', label: '2010s', slug: null, strength: 100 })],
        directors: [
          trait({ type: 'director', label: 'Denis Villeneuve', slug: 'dv', strength: 100 }),
        ],
      }),
    );
    expect(text).toBe(
      'Mostly science fiction and thriller, from the 2010s, and drawn to the films of Denis Villeneuve.',
    );
  });

  it('leads with a format when it is strong, and manages with only a person', () => {
    expect(
      describeTaste(
        profile({
          formats: [trait({ type: 'format', label: 'Anime', slug: 'anime', strength: 90 })],
          genres: [trait({ label: 'Fantasy', strength: 100 })],
        }),
      ),
    ).toBe('Mostly anime and fantasy.');
    expect(
      describeTaste(
        profile({ artists: [trait({ type: 'artist', label: 'Miles Davis', strength: 100 })] }),
      ),
    ).toBe('Drawn to the music of Miles Davis.');
  });

  it('prefers a director to a creator, an artist to an actor', () => {
    const both = describeTaste(
      profile({
        actors: [trait({ type: 'actor', label: 'An Actor', strength: 100 })],
        creators: [trait({ type: 'creator', label: 'A Creator', strength: 100 })],
      }),
    );
    expect(both).toContain('the series of A Creator');
    expect(both).not.toContain('An Actor');
  });
});

describe('the signature', () => {
  it('takes the strongest of each type, strongest first, and leaves out the faint', () => {
    const result = signatureOf(
      profile({
        genres: [
          trait({ label: 'Science Fiction', strength: 100 }),
          trait({ label: 'Thriller', strength: 80 }),
          trait({ label: 'Drama', strength: 60 }),
          trait({ label: 'Western', strength: 50 }),
          trait({ label: 'Faint', strength: 10 }),
        ],
        formats: [trait({ type: 'format', label: 'Anime', strength: 65 })],
        decades: [trait({ type: 'decade', label: '2010s', strength: 90 })],
        directors: [
          trait({ type: 'director', label: 'Denis Villeneuve', strength: 95 }),
          trait({ type: 'director', label: 'Christopher Nolan', strength: 45 }),
          trait({ type: 'director', label: 'Someone Faint', strength: 20 }),
        ],
      }),
    );
    expect(result.map((entry) => entry.label)).toEqual([
      'Science Fiction',
      'Denis Villeneuve',
      '2010s',
      'Thriller',
      'Drama',
      'Christopher Nolan',
    ]);
  });

  it('is empty for a profile with nothing strong, and honours the limit', () => {
    expect(signatureOf(profile())).toEqual([]);
    const many = Array.from({ length: 5 }, (_, index) =>
      trait({ type: 'artist', label: `Artist ${index}`, strength: 90 - index }),
    );
    expect(signatureOf(profile({ artists: many, genres: [trait()] }), 2)).toHaveLength(2);
  });
});

describe('points', () => {
  it('count a part as its weight times its evidence times its value', () => {
    expect(partPoints({ weight: 0.4, confidence: 1, value: 100 })).toEqual({ earned: 40, of: 40 });
    expect(partPoints({ weight: 0.3, confidence: 0.83, value: 83 })).toEqual({
      earned: 21,
      of: 30,
    });
    expect(partPoints({ weight: 0.4, confidence: 0.71, value: 100 })).toEqual({
      earned: 28,
      of: 40,
    });
  });

  it('are nothing without a value, and negative for opposite opinions', () => {
    expect(partPoints({ weight: 0.3, confidence: 0, value: null })).toEqual({ earned: 0, of: 30 });
    expect(partPoints({ weight: 0.3, confidence: 1, value: -74 }).earned).toBe(-22);
  });
});
