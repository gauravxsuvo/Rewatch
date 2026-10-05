import type { Favourites } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  cardIdentity,
  drawable,
  halvesOf,
  hoursOf,
  initialsOf,
  isTrustedArtwork,
  nameSize,
  parseLook,
  pickShelf,
  printable,
  printableTitle,
  quoteOf,
  snippet,
  titleSize,
} from './share';

const media = (id: string, title: string, posterUrl: string | null = null) => ({
  id,
  kind: 'film' as const,
  title,
  releaseDate: null,
  releaseYear: 2016,
  posterUrl,
  position: null,
  byline: null,
  address: { kind: 'film' as const, slug: id, path: [] },
});

const favourites = (
  entries: Array<[Favourites['categories'][number]['category'], string[]]>,
): Favourites => ({
  categories: entries.map(([category, titles]) => ({
    category,
    items: titles.map((title, position) => ({
      position,
      media: media(
        `${category}-${position}`,
        title,
        `https://image.tmdb.org/t/p/w500/${position}.jpg`,
      ),
      person: null,
    })),
  })),
});

describe('share card looks', () => {
  it('falls back to night for anything it does not know', () => {
    expect(parseLook('paper')).toBe('paper');
    expect(parseLook('ember')).toBe('ember');
    expect(parseLook('neon')).toBe('night');
    expect(parseLook(undefined)).toBe('night');
    expect(parseLook(null)).toBe('night');
  });
});

describe('what can be printed', () => {
  it('accepts plain Latin text, accents and ordinary punctuation', () => {
    expect(drawable('Maya Okafor')).toBe(true);
    expect(drawable('José Núñez-Ångström')).toBe(true);
    expect(drawable('Rory’s “Picks”')).toBe(true);
  });

  it('refuses scripts and emoji the bundled fonts do not hold', () => {
    expect(drawable('宮崎駿')).toBe(false);
    expect(drawable('Анна')).toBe(false);
    expect(drawable('Maya 🎬')).toBe(false);
  });

  it('prints the display name, or the username when the name cannot be set', () => {
    expect(cardIdentity('  Maya   Okafor ', 'maya')).toEqual({
      name: 'Maya Okafor',
      showHandle: true,
    });
    expect(cardIdentity(null, 'maya')).toEqual({ name: 'maya', showHandle: false });
    expect(cardIdentity('宮崎駿', 'miyazaki')).toEqual({ name: 'miyazaki', showHandle: false });
  });

  it('cuts a very long name with an ellipsis', () => {
    const { name } = cardIdentity('A'.repeat(60), 'a');
    expect(name).toHaveLength(36);
    expect(name.endsWith('…')).toBe(true);
  });

  it('sets longer names smaller', () => {
    expect(nameSize('Maya')).toBeGreaterThan(nameSize('Maya Okafor-Whitfield'));
    expect(nameSize('x'.repeat(40))).toBeLessThan(nameSize('x'.repeat(20)));
  });

  it('makes initials from the first two words', () => {
    expect(initialsOf('maya okafor jones')).toBe('MO');
    expect(initialsOf('maya')).toBe('M');
    expect(initialsOf('')).toBe('?');
  });
});

describe('numbers', () => {
  it('turns minutes into whole hours with thousands separators', () => {
    expect(hoursOf(77_040)).toBe('1,284');
    expect(hoursOf(29)).toBe('0');
    expect(hoursOf(90)).toBe('2');
  });
});

describe('the favourites shelf', () => {
  it('leads with films and shows at most four', () => {
    const shelf = pickShelf(favourites([['film', ['A', 'B', 'C', 'D', 'E']]]));
    expect(shelf).toMatchObject({ category: 'film', label: 'Favourite films', square: false });
    expect(shelf!.items.map((item) => item.title)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('moves on to the next category when films are empty', () => {
    const shelf = pickShelf(
      favourites([
        ['film', []],
        ['series', []],
        ['album', ['OK Computer', 'Blonde']],
      ]),
    );
    expect(shelf).toMatchObject({ category: 'album', label: 'Favourite albums', square: true });
    expect(shelf!.items).toHaveLength(2);
  });

  it('has nothing to show for people only, or when favourites are hidden', () => {
    expect(pickShelf(null)).toBeNull();
    expect(pickShelf(favourites([['artist', []]]))).toBeNull();
    expect(
      pickShelf({
        categories: [
          {
            category: 'film',
            items: [{ position: 0, media: null, person: null }],
          },
        ],
      }),
    ).toBeNull();
  });
});

describe('where artwork may be fetched from', () => {
  it('allows the catalog artwork hosts over https only', () => {
    expect(isTrustedArtwork('https://image.tmdb.org/t/p/w500/a.jpg')).toBe(true);
    expect(isTrustedArtwork('https://s4.anilist.co/file/a.jpg')).toBe(true);
    expect(isTrustedArtwork('https://coverartarchive.org/release-group/x/front-500')).toBe(true);
    expect(isTrustedArtwork('https://ia800000.us.archive.org/1/items/x/y.jpg')).toBe(true);
    expect(isTrustedArtwork('http://image.tmdb.org/t/p/w500/a.jpg')).toBe(false);
  });

  it('does not count our own uploads, so a profile picture skips the image optimiser', () => {
    expect(
      isTrustedArtwork('/api/v1/files/avatars/00000000-0000-4000-8000-000000000000.webp'),
    ).toBe(false);
    expect(
      isTrustedArtwork('https://cdn.rewatch.cc/avatars/00000000-0000-4000-8000-000000000000.webp'),
    ).toBe(false);
  });

  it('refuses everything else, including look-alikes and private addresses', () => {
    expect(isTrustedArtwork('https://evil.example/archive.org')).toBe(false);
    expect(isTrustedArtwork('https://archive.org.evil.example/a.jpg')).toBe(false);
    expect(isTrustedArtwork('https://notarchive.org/a.jpg')).toBe(false);
    expect(isTrustedArtwork('http://169.254.169.254/latest')).toBe(false);
    expect(isTrustedArtwork('not a url')).toBe(false);
  });
});

describe('words from someone else on a picture', () => {
  it('drops what the fonts cannot set and tidies the spaces', () => {
    expect(printable('Loved it 🎬   so  much')).toBe('Loved it so much');
    expect(printable('宮崎駿 is great')).toBe('is great');
    expect(printable('宮崎駿')).toBe('');
    expect(printable('Café “quotes”\nand lines')).toBe('Café “quotes” and lines');
  });

  it('cuts at a word and says so', () => {
    expect(snippet('Short and sweet.', 50)).toBe('Short and sweet.');
    const cut = snippet(
      'A film about language that quietly rearranges how you feel about time.',
      40,
    );
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(40);
    expect(cut).not.toMatch(/ …$/);
    expect(cut).toBe('A film about language that quietly…');
  });

  it('turns a rating into half stars', () => {
    expect(halvesOf(null)).toBe(0);
    expect(halvesOf(10)).toBe(1);
    expect(halvesOf(90)).toBe(9);
    expect(halvesOf(100)).toBe(10);
    expect(halvesOf(250)).toBe(10);
  });

  it('prefers a title the fonts can set', () => {
    expect(printableTitle('Arrival', null)).toBe('Arrival');
    expect(printableTitle('千と千尋の神隠し', 'Spirited Away')).toBe('Spirited Away');
    expect(printableTitle('千と千尋の神隠し', null)).toBe('');
    expect(printableTitle('Amélie', null)).toBe('Amélie');
  });

  it('sets a longer title smaller', () => {
    expect(titleSize('Up', [90, 70, 50, 40])).toBe(90);
    expect(titleSize('x'.repeat(30), [90, 70, 50, 40])).toBe(50);
    expect(titleSize('x'.repeat(80), [90, 70, 50, 40])).toBe(40);
  });
});

describe('what a review may print on a picture', () => {
  it('prints the start of a review that has no spoilers', () => {
    const { quote, spoilers } = quoteOf(
      { body: 'A quiet, lovely film.', containsSpoilers: false },
      100,
    );
    expect(quote).toBe('A quiet, lovely film.');
    expect(spoilers).toBe(false);
  });

  it('never prints a review with spoilers, whoever is asking', () => {
    const result = quoteOf(
      { body: 'The ending is that he was dead all along.', containsSpoilers: true },
      200,
    );
    expect(result).toEqual({ quote: null, spoilers: true });
  });

  it('prints nothing when the text is hidden from this reader or cannot be set', () => {
    expect(quoteOf({ body: null, containsSpoilers: false }, 100)).toEqual({
      quote: null,
      spoilers: false,
    });
    expect(quoteOf({ body: '最高の映画', containsSpoilers: false }, 100)).toEqual({
      quote: null,
      spoilers: false,
    });
  });
});
