import { describe, expect, it } from 'vitest';
import { platformsFor } from '../../availability/platforms';
import type { ProviderHttpClient } from '../http';
import { contentRating, languageFromIso3 } from '../normalize';
import { ProviderError, type NormalizedMedia } from '../types';
import { normalizeStreamingLinks } from './anilist';
import { applyCollection, comparable, createItunesEnricher, pickCollection } from './itunes';
import { normalizeMusicBrainz, type MbReleaseGroup } from './musicbrainz';
import {
  movieCertification,
  normalizeTmdbMovie,
  normalizeTmdbSeries,
  normalizeWatchProviders,
  seriesCertification,
  type TmdbMovie,
  type TmdbSeries,
} from './tmdb';

describe('age certifications', () => {
  it('reads the spellings providers use, on the two scales the catalog keeps', () => {
    expect(contentRating('PG-13')).toBe('PG-13');
    expect(contentRating(' pg13 ')).toBe('PG-13');
    expect(contentRating('NC17')).toBe('NC-17');
    expect(contentRating('R')).toBe('R');
    expect(contentRating('TV-MA')).toBe('TV-MA');
    expect(contentRating('TVMA')).toBe('TV-MA');
    expect(contentRating('TV14')).toBe('TV-14');
    expect(contentRating('tv-y7')).toBe('TV-Y7');
    expect(contentRating('G')).toBe('G');
  });

  it('does not invent a rating from what is not one', () => {
    for (const value of [
      'NR',
      'Unrated',
      'Not Rated',
      '18',
      '12A',
      'X',
      '',
      '   ',
      null,
      undefined,
    ]) {
      expect(contentRating(value), String(value)).toBeNull();
    }
  });
});

describe('languages of music', () => {
  it('turns the three-letter codes into the catalog language where there is a short one', () => {
    expect(languageFromIso3('eng')).toBe('en');
    expect(languageFromIso3('JPN')).toBe('ja');
    expect(languageFromIso3('fra')).toBe('fr');
    expect(languageFromIso3('zho')).toBe('zh');
    expect(languageFromIso3('en')).toBe('en');
  });

  it('keeps three letters where there is no short code, and nothing for "several" or "no words"', () => {
    expect(languageFromIso3('yue2')).toBeNull();
    expect(languageFromIso3('xyz')).toBe('xyz');
    for (const value of ['mul', 'zxx', 'und', '', null, undefined]) {
      expect(languageFromIso3(value), String(value)).toBeNull();
    }
  });
});

const date = (certification: string, type: number) => ({ certification, type });
const releases = (country: string, ...items: ReturnType<typeof date>[]) => ({
  iso_3166_1: country,
  release_dates: items,
});
const movie = (results: NonNullable<TmdbMovie['release_dates']>['results']): TmdbMovie => ({
  id: 1,
  title: 'A Film',
  original_language: 'fr',
  release_dates: { results },
});

describe("TMDB's certifications", () => {
  it('takes the US theatrical certification of a film, else a premiere, else the first given', () => {
    expect(
      movieCertification(
        movie([
          releases('US', date('', 1), date('PG-13', 3), date('R', 4)),
          releases('GB', date('15', 3)),
        ]),
      ),
    ).toBe('PG-13');
    expect(movieCertification(movie([releases('US', date('R', 2), date('PG', 4))]))).toBe('R');
    expect(movieCertification(movie([releases('US', date('NC-17', 4))]))).toBe('NC-17');
  });

  it('leaves a film without a US certification, or with only "NR", unrated', () => {
    expect(movieCertification(movie([releases('GB', date('15', 3))]))).toBeNull();
    expect(movieCertification(movie([releases('US', date('NR', 3), date('', 4))]))).toBeNull();
    expect(movieCertification({ id: 1, title: 'A Film' })).toBeNull();
  });

  it('takes the US rating of a series', () => {
    const series: TmdbSeries = {
      id: 2,
      name: 'A Series',
      content_ratings: {
        results: [
          { iso_3166_1: 'GB', rating: '15' },
          { iso_3166_1: 'US', rating: 'TV-MA' },
        ],
      },
    };
    expect(seriesCertification(series)).toBe('TV-MA');
    expect(seriesCertification({ id: 3, name: 'Another' })).toBeNull();
  });

  it('puts the rating and the language on the normalised work', () => {
    const film = normalizeTmdbMovie(movie([releases('US', date('R', 3))]));
    expect(film.contentRating).toBe('R');
    expect(film.originalLanguage).toBe('fr');
    const show = normalizeTmdbSeries(
      {
        id: 4,
        name: 'Show',
        original_language: 'ko',
        content_ratings: { results: [{ iso_3166_1: 'US', rating: 'TV-14' }] },
      },
      [],
    );
    expect(show.contentRating).toBe('TV-14');
    expect(show.originalLanguage).toBe('ko');
  });
});

describe('the language of an album', () => {
  const group: MbReleaseGroup = { id: 'g', title: 'Un disque', 'first-release-date': '2001-01-01' };
  const release = {
    id: 'r',
    'text-representation': { language: 'fra' },
    media: [{ position: 1, tracks: [{ id: 't', position: 1, title: 'Une chanson' }] }],
  };

  it('is the language the release is sung in, on the album and its tracks', () => {
    const album = normalizeMusicBrainz(group, release);
    expect(album.originalLanguage).toBe('fr');
    expect(album.children[0]!.originalLanguage).toBe('fr');
  });

  it('is left out when the release does not say, or is instrumental', () => {
    expect(normalizeMusicBrainz(group, null).originalLanguage).toBeNull();
    expect(
      normalizeMusicBrainz(group, { ...release, 'text-representation': { language: 'zxx' } })
        .originalLanguage,
    ).toBeNull();
  });
});

describe('the codes that find an album and its songs at a service', () => {
  const group: MbReleaseGroup = {
    id: 'g',
    title: 'Abbey Road',
    'first-release-date': '1969-09-26',
  };
  const release = {
    id: 'r',
    barcode: '0602537824913',
    media: [
      {
        position: 1,
        tracks: [
          {
            id: 't1',
            position: 1,
            title: 'Come Together',
            recording: { id: 'rec1', isrcs: ['not-a-code', 'GBAYE0601690', 'GBAYE0601691'] },
          },
          { id: 't2', position: 2, title: 'Something', recording: { id: 'rec2', isrcs: [] } },
          { id: 't3', position: 3, title: 'Octopus' },
        ],
      },
    ],
  };

  it("keeps the album's barcode and the first well-formed ISRC of each song", () => {
    const album = normalizeMusicBrainz(group, release);
    expect(album.attributes).toMatchObject({ barcode: '0602537824913' });
    expect(album.children[0]!.attributes).toEqual({ isrc: 'GBAYE0601690' });
    expect(album.children[1]!.attributes ?? {}).not.toHaveProperty('isrc');
    expect(album.children[2]!.attributes ?? {}).not.toHaveProperty('isrc');
  });

  it('leaves out a barcode that is not digits', () => {
    expect(
      normalizeMusicBrainz(group, { ...release, barcode: 'none' }).attributes,
    ).not.toHaveProperty('barcode');
    expect(normalizeMusicBrainz(group, { ...release, barcode: '' }).attributes).not.toHaveProperty(
      'barcode',
    );
    expect(normalizeMusicBrainz(group, null).attributes).not.toHaveProperty('barcode');
  });
});

describe('where to watch, from the source', () => {
  const entry = (id: number, name: string, priority: number, logo: string | null = '/x.jpg') => ({
    provider_id: id,
    provider_name: name,
    logo_path: logo,
    display_priority: priority,
  });

  it('keeps each country with offers, the busiest services first, free and ad-supported together', () => {
    const result = normalizeWatchProviders({
      results: {
        US: {
          link: 'https://example.test/us',
          flatrate: [entry(2, 'Second', 5), entry(1, 'First', 1), entry(1, 'First again', 9)],
          free: [entry(7, 'Free One', 3)],
          ads: [entry(8, 'Ad One', 2), entry(7, 'Free One', 3)],
          rent: [entry(3, 'Rent One', 1)],
        },
        GB: { link: 'https://example.test/gb' },
        ZZZ: { flatrate: [entry(1, 'Nope', 1)] },
        in: { flatrate: [entry(1, 'Lower case', 1)] },
      },
    });
    expect(Object.keys(result)).toEqual(['US']);
    expect(result.US!.stream.map((provider) => provider.name)).toEqual(['First', 'Second']);
    expect(result.US!.free.map((provider) => provider.name)).toEqual(['Ad One', 'Free One']);
    expect(result.US!.rent.map((provider) => provider.id)).toEqual(['3']);
    expect(result.US!.buy).toEqual([]);
    expect(result.US!.link).toBe('https://example.test/us');
    expect(result.US!.stream[0]).toEqual({ id: '1', name: 'First', logoPath: '/x.jpg' });
  });

  it('is empty when the source has nothing', () => {
    expect(normalizeWatchProviders({})).toEqual({});
    expect(normalizeWatchProviders({ results: undefined })).toEqual({});
  });
});

describe('where an anime streams', () => {
  it('keeps the streaming sites, once each, with a web address', () => {
    const links = normalizeStreamingLinks([
      {
        site: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/x',
        type: 'STREAMING',
        icon: 'https://cdn.test/c.png',
      },
      { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/y', type: 'STREAMING' },
      {
        site: 'Netflix',
        url: 'https://www.netflix.com/title/1',
        type: 'STREAMING',
        isDisabled: true,
      },
      { site: 'Official Site', url: 'https://example.test', type: 'INFO' },
      { site: 'Odd', url: 'ftp://example.test', type: 'STREAMING' },
      { site: 'Hulu', url: 'https://www.hulu.com/series/1', type: 'STREAMING' },
    ]);
    expect(links.map((link) => link.site)).toEqual(['Crunchyroll', 'Hulu']);
    expect(links[0]!.icon).toBe('https://cdn.test/c.png');
    expect(normalizeStreamingLinks(null)).toEqual([]);
  });
});

describe("the music store's answer", () => {
  const album = (): NormalizedMedia => ({
    kind: 'album',
    externalIds: [{ namespace: 'musicbrainz:release-group', id: 'g' }],
    title: 'Blonde (Deluxe Edition)',
    genres: [],
    credits: [
      {
        person: { kind: 'person', name: 'Frank Ocean', externalIds: [{ namespace: 'x', id: '1' }] },
        role: 'artist',
        isPrimary: true,
      },
    ],
    children: ['Nikes', 'Ivy', 'Pink + White'].map((title, index) => ({
      kind: 'track' as const,
      externalIds: [{ namespace: 'musicbrainz:track', id: `t${index}` }],
      position: index + 1,
      title,
      genres: [],
      credits: [],
      children: [],
      relations: [],
    })),
    relations: [],
  });
  const collection = {
    wrapperType: 'collection',
    collectionId: 111,
    collectionName: 'Blonde',
    artistName: 'Frank Ocean',
    trackCount: 3,
    collectionExplicitness: 'explicit',
    collectionViewUrl: 'https://music.apple.com/us/album/blonde/111?uo=4',
  };
  const song = (id: number, name: string, number: number, explicitness: string) => ({
    wrapperType: 'track',
    trackId: id,
    trackName: name,
    trackNumber: number,
    discNumber: 1,
    trackExplicitness: explicitness,
    trackViewUrl: `https://music.apple.com/us/album/blonde/111?i=${id}&uo=4`,
  });

  it('compares titles without the edition, the accents or the case', () => {
    expect(comparable('Blonde (Deluxe Edition)')).toBe('blonde');
    expect(comparable('Ágætis byrjun - Remastered 2020')).toBe('agaetis byrjun');
    expect(comparable('OK  Computer')).toBe('ok computer');
  });

  it('finds the same album by title and artist, the closest in length', () => {
    const picked = pickCollection(album(), [
      { ...collection, collectionId: 1, collectionName: 'Another Album' },
      { ...collection, collectionId: 2, trackCount: 20 },
      { ...collection, collectionId: 3 },
      { ...collection, collectionId: 4, artistName: 'Someone Else' },
    ]);
    expect(picked?.collectionId).toBe(3);
    expect(pickCollection(album(), [{ ...collection, collectionName: 'Nope' }])).toBeNull();
  });

  it('marks the album and each song, and keeps the store ids', () => {
    const enriched = applyCollection(album(), collection, [
      collection,
      song(1, 'Nikes', 1, 'explicit'),
      song(2, 'Ivy', 2, 'notExplicit'),
      song(3, 'Pink + White', 3, 'cleaned'),
    ]);
    expect(enriched.explicit).toBe(true);
    expect(enriched.attributes).toMatchObject({
      appleMusicId: '111',
      appleMusicUrl: 'https://music.apple.com/us/album/blonde/111?uo=4',
    });
    expect(enriched.children.map((track) => track.explicit)).toEqual([true, false, false]);
    expect(enriched.children[1]!.attributes).toEqual({
      appleMusicId: '2',
      appleMusicUrl: 'https://music.apple.com/us/album/blonde/111?i=2&uo=4',
    });
    // An address that is not one of the store's pages is not kept.
    const odd = applyCollection(
      album(),
      { ...collection, collectionViewUrl: 'https://evil.test/x' },
      [collection],
    );
    expect(odd.attributes).not.toHaveProperty('appleMusicUrl');
  });

  it('matches by title when the track lists differ, and leaves an unmatched song unmarked', () => {
    const enriched = applyCollection(
      album(),
      { ...collection, collectionExplicitness: 'notExplicit' },
      [song(1, 'Ivy', 9, 'explicit'), song(2, 'Bonus Track', 10, 'explicit')],
    );
    expect(enriched.children.map((track) => track.explicit)).toEqual([undefined, true, undefined]);
    expect(enriched.explicit).toBe(true);
  });

  it('asks the store twice and enriches, and ignores a store that fails', async () => {
    const asked: string[] = [];
    const http = {
      getJson: async (path: string) => {
        asked.push(path);
        return path === '/search'
          ? { results: [collection] }
          : { results: [collection, song(1, 'Nikes', 1, 'explicit')] };
      },
    } as unknown as ProviderHttpClient;
    const enriched = await createItunesEnricher(http)(album());
    expect(asked).toEqual(['/search', '/lookup']);
    expect(enriched.attributes).toMatchObject({ appleMusicId: '111' });

    const down = {
      getJson: async () => {
        throw new ProviderError('itunes', 'unavailable', 'down');
      },
    } as unknown as ProviderHttpClient;
    const untouched = album();
    expect(await createItunesEnricher(down)(untouched)).toBe(untouched);

    const broken = {
      getJson: async () => {
        throw new TypeError('a bug is not hidden');
      },
    } as unknown as ProviderHttpClient;
    await expect(createItunesEnricher(broken)(album())).rejects.toThrow('a bug is not hidden');
  });
});

describe('the music services shown for an album', () => {
  it('lists the direct links first, then a search for each main service that has none', () => {
    const platforms = platformsFor(
      [
        { id: 'spotify', url: 'https://open.spotify.com/album/1' },
        { id: 'itunes', url: 'https://music.apple.com/album/1' },
        { id: 'napster', url: 'https://napster.test/1' },
      ],
      'Frank Ocean Blonde',
    );
    expect(platforms.map((platform) => [platform.id, platform.direct])).toEqual([
      ['spotify', true],
      ['appleMusic', true],
      ['youtubeMusic', false],
      ['deezer', false],
      ['tidal', false],
      ['amazonMusic', false],
    ]);
    const search = platforms.find((platform) => platform.id === 'deezer')!;
    expect(search.url).toBe('https://www.deezer.com/search/Frank%20Ocean%20Blonde');
  });

  it('is all searches when nothing is known', () => {
    const platforms = platformsFor([], 'x');
    expect(platforms).toHaveLength(6);
    expect(platforms.every((platform) => !platform.direct)).toBe(true);
  });
});
