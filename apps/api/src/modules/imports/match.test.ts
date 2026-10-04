import { describe, expect, it } from 'vitest';
import { pickCandidate, similarity, titleKey } from './match';

const film = (title: string, year: number | null) => ({ title, year });

describe('titleKey', () => {
  it('sets case, accents, punctuation and spacing aside', () => {
    expect(titleKey('Spider-Man: Into the Spider-Verse')).toBe('spidermanintothespiderverse');
    expect(titleKey('spider man  into the spiderverse')).toBe('spidermanintothespiderverse');
    expect(titleKey('Amélie')).toBe('amelie');
    expect(titleKey('Ørnen')).toBe('ornen');
    expect(titleKey('Léon: The Professional')).toBe(titleKey('Leon - The Professional'));
  });

  it('keeps digits, so numbers in a title still tell films apart', () => {
    expect(titleKey('2001: A Space Odyssey')).toBe('2001aspaceodyssey');
    expect(titleKey('Se7en')).not.toBe(titleKey('Seven'));
  });

  it('is empty for a title with no letters or digits in the Latin alphabet', () => {
    expect(titleKey('千と千尋の神隠し')).toBe('');
  });
});

describe('similarity', () => {
  it('is 1 for the same words and 0 for none shared', () => {
    expect(similarity('The Dark Knight', 'Dark Knight, The')).toBe(1);
    expect(similarity('Alien', 'Heat')).toBe(0);
  });

  it('treats "&" as "and", which does not count as a word', () => {
    expect(similarity('Fast & Furious', 'Fast and Furious')).toBe(1);
  });

  it('is the share of the words in common', () => {
    expect(similarity('Toy Story 3', 'Toy Story')).toBeCloseTo(2 / 3);
  });
});

describe('pickCandidate', () => {
  it('takes the film with the same title and year', () => {
    const hits = [film('Dune', 1984), film('Dune', 2021)];
    expect(pickCandidate({ name: 'Dune', year: 2021 }, hits)).toBe(hits[1]);
    expect(pickCandidate({ name: 'Dune', year: 1984 }, hits)).toBe(hits[0]);
  });

  it('allows a year off by one, and prefers the exact year among equal titles', () => {
    const hits = [film('Parasite', 2020), film('Parasite', 2019)];
    expect(pickCandidate({ name: 'Parasite', year: 2019 }, hits)).toBe(hits[1]);
    expect(
      pickCandidate({ name: 'Parasite', year: 2018 }, [film('Parasite', 2019)]),
    ).not.toBeNull();
  });

  it('allows an exact title a few years off (older films are dated loosely) but not many', () => {
    expect(
      pickCandidate({ name: 'Metropolis', year: 1927 }, [film('Metropolis', 1925)]),
    ).not.toBeNull();
    expect(
      pickCandidate({ name: 'Metropolis', year: 1927 }, [film('Metropolis', 2001)]),
    ).toBeNull();
  });

  it('does not take a different film', () => {
    expect(pickCandidate({ name: 'Heat', year: 1995 }, [film('Heat Wave', 1995)])).toBeNull();
    expect(pickCandidate({ name: 'Alien', year: 1979 }, [film('Aliens', 1986)])).toBeNull();
    expect(pickCandidate({ name: 'Heat', year: 1995 }, [])).toBeNull();
  });

  it('accepts a close title only with the year to back it', () => {
    const hits = [film('Lock, Stock and Two Smoking Barrels', 1998)];
    expect(pickCandidate({ name: 'Lock, Stock & Two Smoking Barrels', year: 1998 }, hits)).toBe(
      hits[0],
    );
    const near = [film('The Lord of the Rings: The Fellowship of the Ring', 2001)];
    expect(
      pickCandidate({ name: 'Lord of the Rings: Fellowship of the Ring', year: 2001 }, near),
    ).toBe(near[0]);
    // No year to check: a looser title is not enough.
    expect(
      pickCandidate({ name: 'Toy Story', year: null }, [film('Toy Story 3', 2010)]),
    ).toBeNull();
  });

  it('takes an exact title when the export has no year, or the source does not', () => {
    expect(pickCandidate({ name: 'Arrival', year: null }, [film('Arrival', 2016)])).not.toBeNull();
    expect(pickCandidate({ name: 'Arrival', year: 2016 }, [film('Arrival', null)])).not.toBeNull();
  });

  it('breaks a tie by the source’s own order', () => {
    const hits = [film('Crash', 2004), film('Crash', 2004)];
    expect(pickCandidate({ name: 'Crash', year: 2004 }, hits)).toBe(hits[0]);
  });

  it('matches a title with no Latin letters only by its exact text', () => {
    const hits = [film('千と千尋の神隠し', 2001), film('もののけ姫', 1997)];
    expect(pickCandidate({ name: '千と千尋の神隠し', year: 2001 }, hits)).toBe(hits[0]);
    expect(pickCandidate({ name: '千尋', year: 2001 }, hits)).toBeNull();
  });
});
