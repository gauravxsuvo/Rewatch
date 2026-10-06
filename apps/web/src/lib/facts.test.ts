import { CONTENT_RATINGS, AGE_CHOICES, AGE_CHOICE_RATINGS } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { browseHref } from './discovery';
import {
  AGE_LABEL,
  AGE_NOTE,
  EXPLICIT_LABEL,
  factParams,
  hasFacts,
  parseExplicit,
  parseFacts,
  parseLanguage,
  parseRated,
  RATING_HINT,
  ratingSummary,
  toggleAge,
} from './facts';
import { searchHref } from './search';

describe('reading the filters from an address', () => {
  it('takes a language code, and nothing else', () => {
    expect(parseLanguage('ja')).toBe('ja');
    expect(parseLanguage('yue')).toBe('yue');
    for (const bad of ['english', 'E', '1a', 'JA', '', undefined]) {
      expect(parseLanguage(bad), String(bad)).toBeUndefined();
    }
  });

  it('takes the age choices that exist, once each, in the usual order', () => {
    expect(parseRated('r')).toEqual(['r']);
    expect(parseRated('pg13,g,pg13')).toEqual(['g', 'pg13']);
    expect(parseRated('r, nc17')).toEqual(['r', 'nc17']);
    expect(parseRated('x,r')).toEqual(['r']);
    for (const bad of ['x', '', ',', 'PG-13', undefined]) {
      expect(parseRated(bad), String(bad)).toBeUndefined();
    }
  });

  it('takes the lyrics choices', () => {
    expect(parseExplicit('yes')).toBe('yes');
    expect(parseExplicit('no')).toBe('no');
    expect(parseExplicit('maybe')).toBeUndefined();
    expect(parseFacts({ language: 'ko', rated: 'pg', explicit: 'no' })).toEqual({
      language: 'ko',
      rated: ['pg'],
      explicit: 'no',
    });
  });
});

describe('the age choices', () => {
  it('are added and taken away one at a time, and are nothing when none is left', () => {
    expect(toggleAge(undefined, 'r')).toEqual(['r']);
    expect(toggleAge(['r'], 'pg')).toEqual(['pg', 'r']);
    expect(toggleAge(['pg', 'r'], 'pg')).toEqual(['r']);
    expect(toggleAge(['r'], 'r')).toBeUndefined();
  });

  it('are said in words, and each certification has a hint', () => {
    for (const choice of AGE_CHOICES) {
      expect(AGE_LABEL[choice]).toBeTruthy();
      // The note names every certification the choice holds.
      for (const rating of AGE_CHOICE_RATINGS[choice]) {
        expect(AGE_NOTE[choice], `${choice} ${rating}`).toContain(rating);
      }
    }
    for (const rating of CONTENT_RATINGS) expect(RATING_HINT[rating], rating).toBeTruthy();
    expect(EXPLICIT_LABEL.yes).toBeTruthy();
  });

  it('are summarised for the filter button', () => {
    expect(ratingSummary({})).toBe('Any');
    expect(ratingSummary({ rated: ['r'] })).toBe('R');
    expect(ratingSummary({ rated: ['pg', 'pg13'] })).toBe('PG, PG-13');
    expect(ratingSummary({ explicit: 'yes' })).toBe('Explicit');
    expect(ratingSummary({ explicit: 'no' })).toBe('Clean');
  });
});

describe('the filters in addresses', () => {
  it('go to the API as the parameters it takes', () => {
    expect(factParams({})).toEqual({});
    expect(factParams({ language: 'ja', rated: ['pg', 'r'], explicit: 'yes' })).toEqual({
      language: 'ja',
      rated: 'pg,r',
      explicit: 'yes',
    });
    expect(hasFacts({})).toBe(false);
    expect(hasFacts({ rated: ['g'] })).toBe(true);
  });

  it('are kept in the Browse address, and left out when empty', () => {
    expect(browseHref({ kind: 'film', language: 'ja', rated: ['pg13', 'r'] })).toBe(
      '/browse?kind=film&language=ja&rated=pg13%2Cr',
    );
    expect(browseHref({ kind: 'album', explicit: 'no' })).toBe('/browse?kind=album&explicit=no');
    expect(browseHref({ rated: [] })).toBe('/browse');
  });

  it('are kept in the Search address', () => {
    expect(searchHref({ q: 'dune', tab: 'works', language: 'en', rated: ['r'] })).toBe(
      '/search?q=dune&type=works&language=en&rated=r',
    );
    expect(searchHref({ q: 'dune', tab: 'songs', explicit: 'yes' })).toBe(
      '/search?q=dune&type=songs&explicit=yes',
    );
    expect(searchHref({ q: 'dune' })).toBe('/search?q=dune');
  });
});
