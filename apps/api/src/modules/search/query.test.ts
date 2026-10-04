import { describe, expect, it } from 'vitest';
import { fold, likePrefix, parseSearch, snippetAround } from './query';

describe('fold', () => {
  it('ignores case and accents', () => {
    expect(fold('Amélie')).toBe('amelie');
    expect(fold('ÉCOLE Über')).toBe('ecole uber');
    expect(fold('Señor')).toBe('senor');
  });

  it('spells out the letters that do not decompose', () => {
    expect(fold('Ørsted')).toBe('orsted');
    expect(fold('Straße')).toBe('strasse');
    expect(fold('Œuvre')).toBe('oeuvre');
    expect(fold('Łódź')).toBe('lodz');
  });
});

describe('parseSearch', () => {
  it('cuts the text into folded words and builds a prefix query', () => {
    const terms = parseSearch('  Dune  Pa ')!;
    expect(terms.words).toEqual(['dune', 'pa']);
    expect(terms.tsQuery).toBe("'dune':* & 'pa':*");
    expect(terms.needle).toBe('dune pa');
    expect(terms.year).toBeNull();
  });

  it('keeps only letters and digits, so no tsquery syntax gets through', () => {
    const terms = parseSearch("a & b | !c ( d ) :* <-> e' \\ f")!;
    expect(terms.words).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(terms.tsQuery).not.toMatch(/[|!()<>\\]/);
    expect(terms.tsQuery).toBe("'a':* & 'b':* & 'c':* & 'd':* & 'e':* & 'f':*");
  });

  it('returns null when nothing searchable is left', () => {
    expect(parseSearch('')).toBeNull();
    expect(parseSearch('  ... !! ')).toBeNull();
  });

  it('keeps non-latin words', () => {
    expect(parseSearch('千と千尋')?.words).toEqual(['千と千尋']);
  });

  it('reads a trailing year as a year, bare or in brackets', () => {
    expect(parseSearch('dune 2021')).toMatchObject({
      words: ['dune'],
      year: 2021,
      needle: 'dune',
      fullNeedle: 'dune 2021',
    });
    expect(parseSearch('Dune (2021)')).toMatchObject({ words: ['dune'], year: 2021 });
    expect(parseSearch('the thing 1982')).toMatchObject({ words: ['the', 'thing'], year: 1982 });
  });

  it('does not take a lone number for a year, nor a number that is not one', () => {
    expect(parseSearch('2001')).toMatchObject({ words: ['2001'], year: null });
    // 2049 is not a year a work comes out in: it is part of the title.
    expect(parseSearch('blade runner 2049', new Date('2026-10-04'))).toMatchObject({
      words: ['blade', 'runner', '2049'],
      year: null,
    });
    expect(parseSearch('apollo 13')).toMatchObject({ words: ['apollo', '13'], year: null });
  });

  it('keeps at most eight words', () => {
    expect(parseSearch('a b c d e f g h i j k')?.words).toHaveLength(8);
  });
});

describe('likePrefix', () => {
  it('takes wildcards literally', () => {
    expect(likePrefix('john_doe')).toBe('john\\_doe%');
    expect(likePrefix('100%')).toBe('100\\%%');
    expect(likePrefix('a\\b')).toBe('a\\\\b%');
  });
});

describe('snippetAround', () => {
  const filler = 'lorem ipsum dolor sit amet '.repeat(30);

  it('returns a short text whole, whitespace tidied', () => {
    expect(snippetAround('A  short\n take.', ['short'])).toBe('A short take.');
  });

  it('centres on the first match, cut at word boundaries, with ellipses', () => {
    const body = `${filler}the ending was perfect ${filler}`;
    const snippet = snippetAround(body, ['perfect']);
    expect(snippet).toContain('perfect');
    expect(snippet.startsWith('… ')).toBe(true);
    expect(snippet.endsWith(' …')).toBe(true);
    expect(snippet.length).toBeLessThan(270);
    expect(snippet).not.toMatch(/\s{2,}/);
  });

  it('matches without regard to accents and case', () => {
    const body = `${filler}Un café très bon ${filler}`;
    expect(snippetAround(body, ['cafe'])).toContain('café');
    expect(snippetAround(body, ['TRES'.toLowerCase()])).toContain('très');
  });

  it('starts at the beginning when the match is early', () => {
    const body = `Perfect from the first scene. ${filler}`;
    const snippet = snippetAround(body, ['perfect']);
    expect(snippet.startsWith('Perfect')).toBe(true);
    expect(snippet.endsWith(' …')).toBe(true);
  });

  it('falls back to the start of the text when no word is found', () => {
    expect(snippetAround(`Beginning ${filler}`, ['zzz']).startsWith('Beginning')).toBe(true);
  });
});
