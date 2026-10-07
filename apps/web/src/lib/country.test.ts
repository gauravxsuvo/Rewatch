import { describe, expect, it } from 'vitest';
import {
  ALL_COUNTRIES,
  countryEntries,
  countrySections,
  parseCountry,
  pickCountry,
  regionFromAcceptLanguage,
  searchCountries,
} from './country';

describe('a country from what a visitor sends', () => {
  it('takes a two-letter code, in any case, and nothing else', () => {
    expect(parseCountry('in')).toBe('IN');
    expect(parseCountry(' GB ')).toBe('GB');
    for (const bad of ['USA', 'U', '1A', '', null, undefined]) {
      expect(parseCountry(bad), String(bad)).toBeNull();
    }
  });

  it('does not take the edge\'s "unknown" for a country', () => {
    for (const unknown of ['XX', 'T1', 'zz']) expect(parseCountry(unknown), unknown).toBeNull();
  });

  it('reads the region of the first language a browser asks for', () => {
    expect(regionFromAcceptLanguage('en-IN,en;q=0.9')).toBe('IN');
    expect(regionFromAcceptLanguage('pt-BR')).toBe('BR');
    expect(regionFromAcceptLanguage('zh-Hant-TW,zh;q=0.8')).toBe('TW');
    expect(regionFromAcceptLanguage('fr')).toBeNull();
    expect(regionFromAcceptLanguage('en;q=0.5')).toBeNull();
    expect(regionFromAcceptLanguage(null)).toBeNull();
  });

  it('prefers what the visitor chose, then the edge, then the browser', () => {
    expect(pickCountry({ chosen: 'fr', edge: 'US', acceptLanguage: 'en-GB' })).toBe('FR');
    expect(pickCountry({ chosen: 'nope', edge: 'DE', acceptLanguage: 'en-GB' })).toBe('DE');
    expect(pickCountry({ edge: 'XX', acceptLanguage: 'en-GB' })).toBe('GB');
    expect(pickCountry({})).toBeNull();
  });
});

describe('every country to choose from', () => {
  it('lists each country and territory once, with a real name', () => {
    expect(new Set(ALL_COUNTRIES).size).toBe(ALL_COUNTRIES.length);
    expect(ALL_COUNTRIES.length).toBeGreaterThanOrEqual(249);
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    for (const code of ALL_COUNTRIES) {
      expect(code, code).toMatch(/^[A-Z]{2}$/);
      // A typo in a code would come back as the code itself.
      expect(names.of(code), code).not.toBe(code);
    }
    for (const code of ['US', 'GB', 'IN', 'AU', 'BR', 'JP', 'XK', 'AE', 'NZ', 'ZA']) {
      expect(ALL_COUNTRIES, code).toContain(code);
    }
  });

  it('sorts by name, and keeps a country the source knows or the visitor has, whatever the code', () => {
    const entries = countryEntries('AU', ['US', 'ZZ'], (code) =>
      code === 'ZZ' ? 'Zedland' : code,
    );
    expect(entries.some((entry) => entry.code === 'ZZ')).toBe(true);
    expect(entries.find((entry) => entry.code === 'AU')?.offers).toBe(false);
    expect(entries.find((entry) => entry.code === 'US')?.offers).toBe(true);
    expect(entries.find((entry) => entry.code === 'ZZ')?.offers).toBe(true);
    const labels = entries.map((entry) => entry.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')));
    // A code that is not on the list is still there when it is the one chosen.
    expect(countryEntries('QQ', []).some((entry) => entry.code === 'QQ')).toBe(true);
  });

  it('shows where the title is available first, then the rest', () => {
    const entries = countryEntries('AU', ['US', 'AU', 'GB']);
    const [here, other] = countrySections(entries);
    expect(here!.heading).toBe('Available for this title');
    expect(here!.entries.map((entry) => entry.label)).toEqual([
      'Australia',
      'United Kingdom',
      'United States',
    ]);
    expect(other!.heading).toBe('Other countries');
    expect(other!.entries.length).toBe(entries.length - 3);
    expect(other!.entries.some((entry) => entry.offers)).toBe(false);
    // With no offers anywhere there is one plain list.
    const plain = countrySections(countryEntries('AU', []));
    expect(plain).toHaveLength(1);
    expect(plain[0]!.heading).toBeNull();
  });
});

describe('searching the countries', () => {
  const entries = countryEntries('AU', ['US']);
  const find = (query: string) => searchCountries(entries, query).map((entry) => entry.code);

  it('gives every country when nothing is typed', () => {
    expect(find('')).toHaveLength(entries.length);
    expect(find('  ')).toHaveLength(entries.length);
    expect(find('!!')).toHaveLength(entries.length);
  });

  it('finds a country by the start of its name, ignoring case and accents', () => {
    expect(find('aus')).toEqual(['AU', 'AT']);
    expect(find('ÅLAND')[0]).toBe('AX');
    expect(find('cote')[0]).toBe('CI');
    expect(find('sao tome')[0]).toBe('ST');
  });

  it('puts a name that starts with the text before one that only has it inside', () => {
    const codes = find('land');
    expect(codes).toContain('IS'); // Iceland has it inside
    expect(codes).toContain('FI'); // Finland too
    // Names starting with "land": none; every hit has it inside, in name order.
    const labels = searchCountries(entries, 'land').map((entry) => entry.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')));
    // Names that start with the text, then a code that is the text, then names with it inside.
    const gu = find('gu');
    expect(gu[0]).toBe('GP'); // Guadeloupe, first of the names starting with "gu"
    expect(gu.slice(0, 3)).toEqual(['GP', 'GU', 'GT']); // Guadeloupe, Guam, Guatemala
    expect(gu.indexOf('GU')).toBeLessThan(gu.indexOf('PY')); // names that merely have it come later
    expect(find('guinea').slice(0, 4).sort()).toEqual(['GN', 'GQ', 'GW', 'PG']);
  });

  it('takes several words, in any order of words inside the name, and "&" as "and"', () => {
    expect(find('south africa')[0]).toBe('ZA');
    expect(find('united states')[0]).toBe('US');
    expect(find('u s')[0]).toBe('US');
    expect(find('trinidad and tobago')[0]).toBe('TT');
    expect(find('bosnia and herz')[0]).toBe('BA');
    expect(find('trinidad & tob')[0]).toBe('TT');
  });

  it('finds a country by what people call it', () => {
    expect(find('uk')[0]).toBe('GB');
    expect(find('usa')[0]).toBe('US');
    expect(find('america')[0]).toBe('US');
    expect(find('holland')[0]).toBe('NL');
    expect(find('ivory coast')[0]).toBe('CI');
    expect(find('czech republic')[0]).toBe('CZ');
    expect(find('burma')[0]).toBe('MM');
    expect(find('uae')[0]).toBe('AE');
    expect(find('korea').slice(0, 2)).toEqual(['KP', 'KR']);
    expect(find('turkey')[0]).toBe('TR');
  });

  it('finds a country by its two-letter code', () => {
    expect(find('gb')[0]).toBe('GB');
    expect(find('NZ')[0]).toBe('NZ');
    expect(find('us')).toContain('US');
  });

  it('finds nothing for what is no country', () => {
    expect(find('zzzzzz')).toEqual([]);
    expect(find('narnia')).toEqual([]);
  });
});
