import { describe, expect, it } from 'vitest';
import {
  countryName,
  fileSrc,
  formatDuration,
  formatRuntime,
  hashIndex,
  languageName,
  mediaHref,
  personHref,
  relationLabel,
} from './media';

describe('fileSrc', () => {
  const key = 'avatars/00000000-0000-4000-8000-000000000000.webp';

  it('proxies a path on the API under /api', () => {
    expect(fileSrc(`/v1/files/${key}`)).toBe(`/api/v1/files/${key}`);
  });

  it('keeps the full address of a file on the CDN as it is', () => {
    expect(fileSrc(`https://cdn.rewatch.cc/${key}`)).toBe(`https://cdn.rewatch.cc/${key}`);
  });

  it('has nothing for no file, and never passes on an address that is not https', () => {
    expect(fileSrc(null)).toBeNull();
    expect(fileSrc(undefined)).toBeNull();
    expect(fileSrc('')).toBeNull();
    // Anything else stays a same-origin address, so it can never load from elsewhere.
    expect(fileSrc('http://cdn.example.com/a.webp')).toMatch(/^\/api/);
    expect(fileSrc('javascript:alert(1)')).toMatch(/^\/api/);
  });
});

describe('mediaHref', () => {
  it('builds URLs for every level', () => {
    expect(mediaHref({ kind: 'film', slug: 'arrival', path: [] })).toBe('/film/arrival');
    expect(mediaHref({ kind: 'series', slug: 'severance', path: [1] })).toBe(
      '/series/severance/season/1',
    );
    expect(mediaHref({ kind: 'series', slug: 'severance', path: [1, 4] })).toBe(
      '/series/severance/season/1/episode/4',
    );
    expect(mediaHref({ kind: 'track', slug: 'reckoner', path: [] })).toBe('/track/reckoner');
  });

  it('keeps season 0 (specials)', () => {
    expect(mediaHref({ kind: 'series', slug: 'x', path: [0, 1] })).toBe(
      '/series/x/season/0/episode/1',
    );
  });
});

describe('personHref', () => {
  it('routes musicians to /artist', () => {
    expect(personHref({ slug: 'radiohead', domain: 'music' })).toBe('/artist/radiohead');
    expect(personHref({ slug: 'bong-joon-ho', domain: 'screen' })).toBe('/person/bong-joon-ho');
  });
});

describe('formatting', () => {
  it('formats runtimes and durations', () => {
    expect(formatRuntime(169)).toBe('2h 49m');
    expect(formatRuntime(120)).toBe('2h');
    expect(formatRuntime(45)).toBe('45m');
    expect(formatRuntime(null)).toBeNull();
    expect(formatDuration(284_000)).toBe('4:44');
    expect(formatDuration(3_723_000)).toBe('1:02:03');
    expect(formatDuration(0)).toBeNull();
  });

  it('names languages and countries', () => {
    expect(languageName('ja')).toBe('Japanese');
    expect(languageName('yue')).toBe('Cantonese');
    expect(countryName('KR')).toBe('South Korea');
  });

  it('labels relations from the viewed side', () => {
    expect(relationLabel('sequel_of', 'outgoing')).toBe('Sequel to');
    expect(relationLabel('sequel_of', 'incoming')).toBe('Sequel');
    expect(relationLabel('soundtrack_of', 'incoming')).toBe('Soundtrack');
  });

  it('hashes deterministically within range', () => {
    expect(hashIndex('abc', 7)).toBe(hashIndex('abc', 7));
    for (const value of ['a', 'b', 'interstellar', '']) {
      expect(hashIndex(value, 5)).toBeGreaterThanOrEqual(0);
      expect(hashIndex(value, 5)).toBeLessThan(5);
    }
  });
});
