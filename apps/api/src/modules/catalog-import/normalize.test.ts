import { describe, expect, it } from 'vitest';
import { mapAniListGenres, mapMusicBrainzGenres, mapTmdbGenres } from './genre-map';
import {
  countryCodes,
  datePartsToString,
  languageCode,
  parseDate,
  plainText,
  slugify,
} from './normalize';

describe('slugify', () => {
  it.each([
    ['Blade Runner 2049', 'blade-runner-2049'],
    ['Dune: Part Two', 'dune-part-two'],
    ['Amélie', 'amelie'],
    ['What’s for Dinner?', 'whats-for-dinner'],
    ['Pink + White', 'pink-white'],
    ['Simon & Garfunkel', 'simon-and-garfunkel'],
    ['  --Tank!--  ', 'tank'],
    ['千と千尋の神隠し', ''],
  ])('%s → %s', (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });

  it('cuts long titles at a word boundary', () => {
    const slug = slugify('a very long title '.repeat(10), 30);
    expect(slug.length).toBeLessThanOrEqual(30);
    expect(slug).not.toMatch(/-$/);
  });
});

describe('parseDate', () => {
  it('keeps complete valid dates', () => {
    expect(parseDate('2014-11-05')).toEqual({ date: '2014-11-05', year: 2014 });
  });
  it('keeps the year of partial dates', () => {
    expect(parseDate('1997')).toEqual({ date: null, year: 1997 });
    expect(parseDate('1997-06')).toEqual({ date: null, year: 1997 });
  });
  it('rejects impossible dates and nonsense', () => {
    expect(parseDate('2021-02-30')).toEqual({ date: null, year: 2021 });
    expect(parseDate('0000-01-01')).toEqual({ date: null, year: null });
    expect(parseDate('soon')).toEqual({ date: null, year: null });
    expect(parseDate('')).toEqual({ date: null, year: null });
  });
});

describe('field helpers', () => {
  it('builds dates from parts', () => {
    expect(datePartsToString({ year: 1998, month: 4, day: 3 })).toBe('1998-04-03');
    expect(datePartsToString({ year: 1998, month: null, day: null })).toBe('1998');
    expect(datePartsToString(null)).toBeNull();
  });

  it('strips markup from descriptions', () => {
    expect(plainText('Line one.<br><br>\n<i>Line</i> &amp; two')).toBe('Line one.\n\nLine & two');
    expect(plainText('   ')).toBeNull();
  });

  it('validates codes', () => {
    expect(languageCode('EN')).toBe('en');
    expect(languageCode('english')).toBeNull();
    expect(countryCodes(['us', 'GB', 'US', 'xx1', null])).toEqual(['US', 'GB']);
  });
});

describe('genre mapping', () => {
  it('maps TMDB names, including combined TV genres', () => {
    expect(mapTmdbGenres(['Science Fiction', 'Drama'])).toEqual(['science-fiction', 'drama']);
    expect(mapTmdbGenres(['Sci-Fi & Fantasy', 'TV Movie'])).toEqual(['science-fiction', 'fantasy']);
  });

  it('maps AniList genres and drops unknown ones', () => {
    expect(mapAniListGenres(['Sci-Fi', 'Slice of Life', 'Ecchi'])).toEqual([
      'science-fiction',
      'slice-of-life',
    ]);
  });

  it('maps free-form MusicBrainz genres, ignoring weakly voted ones', () => {
    expect(
      mapMusicBrainzGenres([
        { name: 'alternative rock', count: 20 },
        { name: 'art rock', count: 12 },
        { name: 'electronic', count: 2 },
      ]),
    ).toEqual(['alternative', 'rock', 'art-rock']);
  });
});
