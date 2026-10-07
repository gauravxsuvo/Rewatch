import { describe, expect, it, vi } from 'vitest';
import { providerFixture } from '../../../../test/support/catalog';
import type { ProviderHttpClient } from '../http';
import { normalizeAniList, normalizeAniListSearch, type AniListMedia } from './anilist';
import { FIXTURE_CATALOG } from './fixture-catalog';
import { FixtureProvider } from './fixture';
import {
  artistQuery,
  MusicBrainzProvider,
  normalizeMusicBrainz,
  normalizeMusicBrainzArtistAlbums,
  normalizeMusicBrainzSearch,
  pickRelease,
  type MbRelease,
  type MbReleaseGroup,
} from './musicbrainz';
import {
  normalizeTmdbMovie,
  normalizeTmdbSearch,
  normalizeTmdbSeries,
  type TmdbMovie,
  type TmdbSeason,
  type TmdbSeries,
} from './tmdb';

describe('TMDB normaliser', () => {
  it('maps a movie with ids, genres, images and credits', () => {
    const film = normalizeTmdbMovie(providerFixture<TmdbMovie>('tmdb-movie-157336'));
    expect(film).toMatchObject({
      kind: 'film',
      title: 'Interstellar',
      originalTitle: null,
      releaseDate: '2014-11-05',
      releaseYear: 2014,
      runtimeMinutes: 169,
      status: 'released',
      originalLanguage: 'en',
      posterUrl: 'https://image.tmdb.org/t/p/w500/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg',
      genres: ['adventure', 'drama', 'science-fiction'],
    });
    expect(film.countries).toEqual(['US', 'GB']);
    expect(film.externalIds).toEqual([
      { namespace: 'tmdb:movie', id: '157336' },
      { namespace: 'imdb', id: 'tt0816692' },
    ]);
    const roles = film.credits.map((c) => `${c.role}:${c.person.name}`);
    expect(roles).toEqual([
      'cast:Matthew McConaughey',
      'cast:Anne Hathaway',
      'cast:Jessica Chastain',
      'director:Christopher Nolan',
      'writer:Christopher Nolan',
      'writer:Jonathan Nolan',
      'composer:Hans Zimmer',
      'cinematographer:Hoyte van Hoytema',
    ]); // the key grip is not a Rewatch role
    expect(film.credits[0]).toMatchObject({ characterName: 'Cooper', position: 0 });
    expect(film.credits[0]!.person.externalIds).toEqual([
      { namespace: 'tmdb:person', id: '10297' },
    ]);
  });

  it('maps a series with seasons (including specials) and episodes', () => {
    const series = normalizeTmdbSeries(providerFixture<TmdbSeries>('tmdb-tv-30991'), [
      providerFixture<TmdbSeason>('tmdb-tv-30991-season-1'),
      providerFixture<TmdbSeason>('tmdb-tv-30991-season-0'),
    ]);
    expect(series).toMatchObject({
      kind: 'series',
      title: 'Cowboy Bebop',
      originalTitle: 'カウボーイビバップ',
      status: 'ended',
      endDate: '1999-04-24',
      runtimeMinutes: 25,
      originalLanguage: 'ja',
      attributes: { network: 'TV Tokyo' },
    });
    // Japanese animation is anime.
    expect(series.genres).toEqual(
      expect.arrayContaining(['animation', 'anime', 'action', 'adventure', 'science-fiction']),
    );
    expect(series.children.map((s) => [s.position, s.title])).toEqual([
      [0, 'Specials'],
      [1, 'Season 1'],
    ]);
    const season1 = series.children[1]!;
    expect(season1.externalIds).toEqual([{ namespace: 'tmdb:season', id: '44771' }]);
    expect(season1.children.map((e) => [e.position, e.title, e.runtimeMinutes])).toEqual([
      [1, 'Asteroid Blues', 25],
      [2, 'Stray Dog Strut', 25],
      [3, 'Honky Tonk Women', 25],
    ]);
    expect(season1.children[0]!.backdropUrl).toBe('https://image.tmdb.org/t/p/w780/still1.jpg');
  });
});

describe('AniList normaliser', () => {
  it('maps a TV anime to a series with a numbered season of placeholder episodes', () => {
    const series = normalizeAniList(
      providerFixture<{ data: { Media: AniListMedia } }>('anilist-1').data.Media,
    );
    expect(series).toMatchObject({
      kind: 'series',
      title: 'Cowboy Bebop',
      originalTitle: 'カウボーイビバップ',
      releaseDate: '1998-04-03',
      endDate: '1999-04-24',
      status: 'ended',
      originalLanguage: 'ja',
      overview:
        'Enter a world in the distant future, where Bounty Hunters roam the solar system.\n\n(Source: Anime News Network)',
    });
    expect(series.externalIds).toEqual([
      { namespace: 'anilist', id: '1' },
      { namespace: 'mal', id: '1' },
    ]);
    expect(series.genres).toEqual(
      expect.arrayContaining([
        'anime',
        'animation',
        'action',
        'adventure',
        'drama',
        'science-fiction',
      ]),
    );
    expect(series.credits.map((c) => `${c.role}:${c.person.name}`)).toEqual([
      'director:Shinichirou Watanabe',
      'composer:Yoko Kanno',
      'writer:Keiko Nobumoto',
      'studio:Sunrise',
    ]);
    expect(series.credits.at(-1)!.person.kind).toBe('group');
    // Only anime relations are kept; the edge describes the node.
    expect(series.relations).toEqual([
      { type: 'related', target: { namespace: 'anilist', id: '5' } },
    ]);
    const season = series.children[0]!;
    expect(season.children).toHaveLength(26);
    expect(season.children[0]).toMatchObject({
      title: 'Episode 1',
      placeholderTitle: true,
      runtimeMinutes: 24,
    });
  });

  it('maps a MOVIE to a film; the original creator of a film is a writer', () => {
    const film = normalizeAniList(
      providerFixture<{ data: { Media: AniListMedia } }>('anilist-199').data.Media,
    );
    expect(film).toMatchObject({
      kind: 'film',
      title: 'Spirited Away',
      originalTitle: '千と千尋の神隠し',
      runtimeMinutes: 125,
      children: [],
    });
    expect(film.credits.map((c) => c.role)).toEqual(['director', 'writer', 'studio']);
  });
});

describe('MusicBrainz normaliser', () => {
  const group = providerFixture<MbReleaseGroup>('musicbrainz-release-group');
  const release = providerFixture<MbRelease>('musicbrainz-release');

  it('represents a release group by its earliest official release', () => {
    expect(pickRelease(group)).toBe('11111111-2222-4333-8444-555555555501');
  });

  it('maps an album with tracks, artists and genres', () => {
    const album = normalizeMusicBrainz(group, release);
    expect(album).toMatchObject({
      kind: 'album',
      title: 'OK Computer',
      releaseDate: '1997-05-21',
      attributes: { albumType: 'Album' },
      posterUrl:
        'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front-500',
      genres: ['alternative', 'rock', 'art-rock'],
    });
    expect(album.credits).toHaveLength(1);
    expect(album.credits[0]).toMatchObject({ role: 'artist', isPrimary: true });
    expect(album.credits[0]!.person).toMatchObject({ kind: 'group', name: 'Radiohead' });
    expect(album.children.map((t) => [t.position, t.title, t.durationMs])).toEqual([
      [1, 'Airbag', 284000],
      [2, 'Paranoid Android', 383000],
      [3, 'Subterranean Homesick Alien', 267000],
    ]);
    // A track has no cover of its own: it carries its album's.
    expect(album.children.map((t) => t.posterUrl)).toEqual(Array(3).fill(album.posterUrl));
    // Tracks without their own credit inherit the album's artists.
    expect(album.children[0]!.credits[0]!.person.name).toBe('Radiohead');
    // "A feat. B": B is a featured artist.
    expect(album.children[2]!.credits.map((c) => [c.person.name, c.role, c.isPrimary])).toEqual([
      ['Radiohead', 'artist', true],
      ['Guest Singer', 'featured_artist', false],
    ]);
  });
});

describe('fixture provider', () => {
  it('serves every catalog entry by kind and key', async () => {
    const provider = new FixtureProvider();
    for (const entry of provider.entries()) {
      const item = await provider.fetchMedia(entry.kind, entry.externalId);
      expect(item.kind).toBe(entry.kind);
    }
    await expect(provider.fetchMedia('film', 'no-such-film')).rejects.toMatchObject({
      reason: 'not_found',
    });
  });

  it('lists works before anything relating to them', () => {
    const seen = new Set<string>();
    for (const item of FIXTURE_CATALOG) {
      for (const relation of item.relations) {
        expect(seen.has(`${relation.target.namespace}:${relation.target.id}`)).toBe(true);
      }
      seen.add(`${item.externalIds[0]!.namespace}:${item.externalIds[0]!.id}`);
    }
  });

  it('hands out copies, so callers cannot corrupt the catalog', async () => {
    const provider = new FixtureProvider();
    const first = await provider.fetchMedia('film', 'arrival');
    first.title = 'changed';
    expect((await provider.fetchMedia('film', 'arrival')).title).toBe('Arrival');
  });
});

describe('provider search results', () => {
  it('TMDB: keeps films and series with a title, drops adult results, cuts to the limit', () => {
    const response = {
      results: [
        {
          id: 1,
          title: 'Arrival',
          release_date: '2016-11-10',
          poster_path: '/a.jpg',
          overview: 'x'.repeat(500),
        },
        { id: 2, title: 'Adult thing', release_date: '2016-01-01', adult: true },
        { id: 3, title: '   ' },
        { id: 4, name: 'A Series', first_air_date: '2011-04-17' },
        { id: 5, title: 'Fifth', release_date: 'soon' },
      ],
    };
    const films = normalizeTmdbSearch('film', response, 10);
    expect(films.map((hit) => hit.externalId)).toEqual(['1', '4', '5']);
    expect(films[0]).toMatchObject({
      kind: 'film',
      title: 'Arrival',
      year: 2016,
      posterUrl: 'https://image.tmdb.org/t/p/w185/a.jpg',
    });
    expect(films[0]!.overview!.length).toBeLessThanOrEqual(200);
    expect(films[1]).toMatchObject({ title: 'A Series', year: 2011 });
    expect(films[2]!.year).toBeNull();
    expect(normalizeTmdbSearch('series', response, 1)).toHaveLength(1);
    expect(normalizeTmdbSearch('film', {}, 5)).toEqual([]);
  });

  it('AniList: splits films (format MOVIE) from series and prefers the English title', () => {
    const hits = [
      {
        id: 10,
        format: 'TV',
        startDate: { year: 2004 },
        title: { romaji: 'Bokura no', english: 'The Show' },
        studios: { nodes: [{ name: 'Studio A' }] },
      },
      {
        id: 11,
        format: 'MOVIE',
        startDate: { year: 2016 },
        title: { romaji: 'Kimi no Na wa.', native: '君の名は。' },
      },
      { id: 12, format: 'OVA', title: { native: '名前だけ' } },
      { id: 13, format: 'TV', title: {} },
    ];
    const series = normalizeAniListSearch('series', hits, 10);
    expect(series.map((hit) => hit.externalId)).toEqual(['10', '12']);
    expect(series[0]).toMatchObject({ title: 'The Show', year: 2004, byline: 'Studio A' });
    expect(series[1]).toMatchObject({ title: '名前だけ', year: null });
    const films = normalizeAniListSearch('film', hits, 10);
    expect(films).toEqual([expect.objectContaining({ externalId: '11', title: 'Kimi no Na wa.' })]);
  });

  it('MusicBrainz: albums with their artist credit and cover art link', () => {
    const groups = [
      {
        id: '11111111-2222-4333-8444-555555555501',
        title: 'OK Computer',
        'first-release-date': '1997-05-21',
        'primary-type': 'Album',
        'artist-credit': [
          { name: 'Radiohead', joinphrase: '', artist: { id: 'a', name: 'Radiohead' } },
        ],
      },
      {
        id: '11111111-2222-4333-8444-555555555502',
        title: 'A Single',
        'primary-type': 'Single',
      },
      {
        id: '11111111-2222-4333-8444-555555555503',
        title: 'Together',
        'first-release-date': '2001',
        'artist-credit': [
          { name: 'A', joinphrase: ' & ', artist: { id: 'a', name: 'A' } },
          { name: 'B', joinphrase: '', artist: { id: 'b', name: 'B' } },
        ],
      },
    ] as MbReleaseGroup[];
    const hits = normalizeMusicBrainzSearch(groups, 10);
    expect(hits.map((hit) => hit.title)).toEqual(['OK Computer', 'Together']);
    expect(hits[0]).toMatchObject({
      kind: 'album',
      year: 1997,
      byline: 'Radiohead',
      posterUrl:
        'https://coverartarchive.org/release-group/11111111-2222-4333-8444-555555555501/front-250',
    });
    expect(hits[1]).toMatchObject({ year: 2001, byline: 'A & B' });
  });

  const radiohead = [{ name: 'Radiohead', joinphrase: '', artist: { id: 'a', name: 'Radiohead' } }];
  const group = (id: string, title: string, type = 'Album', secondary: string[] = []) => ({
    id,
    title,
    'primary-type': type,
    'secondary-types': secondary,
    'first-release-date': '1997-05-21',
  });

  it('MusicBrainz: an artist reads as a discography, studio albums first, oldest first', () => {
    const album = (id: string, title: string, date: string | undefined, secondary: string[] = []) =>
      ({
        id,
        title,
        'primary-type': 'Album',
        'secondary-types': secondary,
        'first-release-date': date,
        'artist-credit': radiohead,
      }) as MbReleaseGroup;
    const hits = normalizeMusicBrainzArtistAlbums(
      [
        album('g-kid', 'Kid A', '2000-10-02'),
        album('g-best', 'The Best Of', '2008', ['Compilation']),
        album('g-undated', 'Unplaced', undefined),
        album('g-ok', 'OK Computer', '1997-05-21'),
        album('g-pablo', 'Pablo Honey', '1993-02-22'),
        { id: 'g-single', title: 'A Single', 'primary-type': 'Single' } as MbReleaseGroup,
      ],
      4,
    );
    expect(hits.map((hit) => hit.title)).toEqual([
      'Pablo Honey',
      'OK Computer',
      'Kid A',
      'Unplaced',
    ]);
    expect(hits[0]).toMatchObject({ kind: 'album', byline: 'Radiohead', year: 1993 });
  });

  it('MusicBrainz: an artist name becomes a query where every word is in the credit', () => {
    expect(artistQuery(['the', 'smiths'])).toMatch(
      /^artist:\(the AND smiths\) AND primarytype:album AND NOT secondarytype:\(live OR /,
    );
    expect(artistQuery(["destiny's", 'child'])).toMatch(/^artist:\("destiny's" AND child\) AND /);
  });

  const karmaPolice = {
    id: 'r1',
    title: 'Karma Police',
    'artist-credit': radiohead,
    releases: [{ id: 'x', status: 'Official', 'release-group': group('g-ok', 'OK Computer') }],
  };

  it('MusicBrainz: songs are asked for with words that cannot be operators, and found in one question', async () => {
    const getJson = vi.fn(async () => ({ recordings: [karmaPolice] }));
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);

    const songs = await provider.searchSongs('Karma AND Police!', 5);
    expect(songs.map((hit) => hit.title)).toEqual(['Karma Police']);
    expect(getJson).toHaveBeenCalledTimes(1);
    expect(getJson).toHaveBeenCalledWith('/ws/2/recording', {
      query: expect.stringContaining('+(recording:karma OR artist:karma) '),
      limit: '100',
      fmt: 'json',
    });
    // "AND" typed by a person is a word that helps, not the operator.
    const { query } = (getJson.mock.calls[0] as unknown as [string, { query: string }])[1];
    expect(query).toMatch(/ \(recording:and OR artist:and\)$/);
    expect(query).toContain('primarytype:(album OR single OR ep)');
  });

  it('MusicBrainz: a song that is only a single is found', async () => {
    const single = {
      id: 'r1',
      title: 'what if we?',
      'first-release-date': '2024-09-06',
      'artist-credit': [
        { name: 'Emi Choi', joinphrase: '', artist: { id: 'e', name: 'Emi Choi' } },
      ],
      releases: [
        {
          id: 'x',
          status: 'Official',
          'release-group': group('g-single', 'what if we?', 'Single'),
        },
      ],
    };
    const getJson = vi.fn(async () => ({ recordings: [single] }));
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);
    expect(await provider.searchSongs('What if we? by emi choi', 5)).toMatchObject([
      { externalId: 'g-single', title: 'what if we?', byline: 'Emi Choi', overview: 'Single' },
    ]);
  });

  it('MusicBrainz: the wide question is only asked when the exact one found nothing', async () => {
    const getJson = vi
      .fn()
      .mockResolvedValueOnce({ recordings: [] })
      .mockResolvedValueOnce({ recordings: [karmaPolice] });
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);
    const songs = await provider.searchSongs('karma polise', 5);
    expect(songs.map((hit) => hit.title)).toEqual(['Karma Police']);
    expect(getJson).toHaveBeenCalledTimes(2);
    expect(getJson.mock.calls[0]![1].query).not.toContain('~');
    expect(getJson.mock.calls[1]![1].query).toContain('polise~2');

    // Nothing found either way is an empty answer, not an error.
    getJson.mockReset().mockResolvedValue({ recordings: [] });
    expect(await provider.searchSongs('zzzz qqqq', 5)).toEqual([]);
    expect(getJson).toHaveBeenCalledTimes(2);
  });

  it('MusicBrainz: the wide question is also asked when the exact one found only something else, and the answers join', async () => {
    const by = (name: string) => [{ name, joinphrase: '', artist: { id: name, name } }];
    const medley = {
      id: 'r-medley',
      title: 'Queen Tribute / Bohemian Rapsody / We Will Rock You',
      'artist-credit': by('Joy Singers'),
      releases: [
        {
          id: 'x',
          status: 'Official',
          'release-group': group('g-live', 'Live', 'Album', ['Live']),
        },
      ],
    };
    const queen = {
      id: 'r-queen',
      title: 'Bohemian Rhapsody',
      'artist-credit': by('Queen'),
      releases: [
        { id: 'y', status: 'Official', 'release-group': group('g-opera', 'A Night at the Opera') },
      ],
    };
    const getJson = vi
      .fn()
      .mockResolvedValueOnce({ recordings: [medley] })
      .mockResolvedValueOnce({ recordings: [medley, queen] });
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);
    const songs = await provider.searchSongs('bohemian rapsody queen', 5);
    expect(getJson).toHaveBeenCalledTimes(2);
    // The real song comes first, though the medley has every typed word and it has a slip in one.
    expect(songs.map((hit) => hit.byline)).toEqual(['Queen', 'Joy Singers']);
  });

  it('MusicBrainz: a song is found by its title and its record', async () => {
    const getJson = vi
      .fn()
      .mockResolvedValueOnce({ recordings: [] })
      .mockResolvedValueOnce({ recordings: [karmaPolice] });
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);
    const songs = await provider.searchSongs('karma police ok computer', 5);
    expect(songs.map((hit) => hit.title)).toEqual(['Karma Police']);
    expect(getJson.mock.calls[1]![1].query).toContain('release:');
  });

  it('MusicBrainz: nothing typed, nothing asked', async () => {
    const getJson = vi.fn();
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);
    expect(await provider.searchSongs('  !! ', 5)).toEqual([]);
    expect(await provider.searchArtists('', 5)).toEqual([]);
    expect(getJson).not.toHaveBeenCalled();
  });

  it('MusicBrainz: artists are asked for by name, apostrophes and all', async () => {
    const getJson = vi.fn(async () => ({
      'release-groups': [{ ...group('g-ok', 'OK Computer'), 'artist-credit': radiohead }],
    }));
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);
    const albums = await provider.searchArtists('Destiny’s Child', 5);
    expect(albums.map((hit) => hit.title)).toEqual(['OK Computer']);
    expect(getJson).toHaveBeenLastCalledWith('/ws/2/release-group', {
      query: expect.stringMatching(/^artist:\("destiny's" AND child\) AND /),
      limit: '50',
      fmt: 'json',
    });
  });

  it('MusicBrainz: an album title keeps its apostrophes too', async () => {
    const getJson = vi.fn(async () => ({ 'release-groups': [] }));
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);
    await provider.search('album', 'Don’t Smile at Me', 5);
    const { query } = (getJson.mock.calls[0] as unknown as [string, { query: string }])[1];
    expect(query).toBe('("don\'t" smile at me) AND primarytype:album');
  });

  it('MusicBrainz: an album title is looked up on its own, not mixed with songs', async () => {
    const getJson = vi.fn(async () => ({
      'release-groups': [{ ...group('g-ok', 'OK Computer'), 'artist-credit': radiohead }],
    }));
    const provider = new MusicBrainzProvider({ getJson } as unknown as ProviderHttpClient);
    expect((await provider.search('album', 'ok computer', 5)).map((hit) => hit.title)).toEqual([
      'OK Computer',
    ]);
    expect(getJson).toHaveBeenCalledTimes(1);
  });

  it('the offline catalog finds titles by every word, ignoring accents and case', async () => {
    const provider = new FixtureProvider();
    expect((await provider.search('film', 'ARRIVAL', 5)).map((hit) => hit.title)).toContain(
      'Arrival',
    );
    expect(await provider.search('film', 'zzzz nothing', 5)).toEqual([]);
    expect(await provider.search('film', '!!', 5)).toEqual([]);
    const albums = await provider.search('album', 'a', 3);
    expect(albums.length).toBeLessThanOrEqual(3);
    expect(albums.every((hit) => hit.kind === 'album')).toBe(true);
  });
});
