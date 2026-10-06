import { describe, expect, it } from 'vitest';
import { parseCountry, pickCountry, regionFromAcceptLanguage } from './country';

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
