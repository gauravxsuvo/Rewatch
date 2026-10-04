import { describe, expect, it } from 'vitest';
import { browseHref, genreGroups } from './discovery';

const genre = (slug: string, type: string, appliesTo: string[]) => ({
  slug,
  name: slug,
  type,
  appliesTo,
});

describe('browseHref', () => {
  it('leaves out what is not set', () => {
    expect(browseHref({})).toBe('/browse');
    expect(browseHref({ kind: 'film', genre: undefined, decade: 1990 })).toBe(
      '/browse?kind=film&decade=1990',
    );
  });
});

describe('genreGroups', () => {
  const all = [
    genre('animation', 'format', ['film', 'series']),
    genre('drama', 'genre', ['film', 'series']),
    genre('ep', 'format', ['album']),
    genre('jazz', 'genre', ['album', 'track']),
  ];

  it('keeps formats apart from genres, and film and TV apart from music', () => {
    expect(genreGroups(all).map((group) => group.title)).toEqual([
      'Film & TV format',
      'Film & TV genre',
      'Release type',
      'Music genre',
    ]);
  });

  it('does not say film and TV when only one side is on offer', () => {
    const films = all.filter((item) => item.appliesTo.includes('film'));
    expect(genreGroups(films).map((group) => group.title)).toEqual(['Format', 'Genre']);
    const albums = all.filter((item) => item.appliesTo.includes('album'));
    expect(genreGroups(albums).map((group) => group.title)).toEqual(['Release type', 'Genre']);
  });

  it('leaves out a group with nothing in it', () => {
    expect(genreGroups([genre('drama', 'genre', ['film'])]).map((group) => group.title)).toEqual([
      'Genre',
    ]);
    expect(genreGroups([])).toEqual([]);
  });

  it('carries each genre once, in its group', () => {
    const groups = genreGroups(all);
    expect(groups.flatMap((group) => group.items.map((item) => item.slug)).sort()).toEqual(
      ['animation', 'drama', 'ep', 'jazz'].sort(),
    );
  });
});
