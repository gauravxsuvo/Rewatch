import { describe, expect, it, vi } from 'vitest';
import type { ProviderHttpClient } from '../catalog-import/http';
import { ProviderError } from '../catalog-import/types';
import { createMusicLinkResolver, deezerByCode, deezerLink, type MusicTarget } from './music-links';
import type { SongLinkClient } from './songlink';
import type { SpotifyClient } from './spotify';

const target = (overrides: Partial<MusicTarget> = {}): MusicTarget => ({
  type: 'album',
  title: 'Abbey Road (Remastered)',
  artist: 'The Beatles',
  appleMusicId: null,
  appleMusicUrl: null,
  barcode: null,
  isrc: null,
  ...overrides,
});

const http = (answer: unknown) =>
  ({ getJson: vi.fn(async () => answer) }) as unknown as ProviderHttpClient & {
    getJson: ReturnType<typeof vi.fn>;
  };

const entry = (title: string, artist: string, link: string) => ({
  title,
  link,
  artist: { name: artist },
});

describe("a streaming service's own page for a work", () => {
  it('is the search result with the same title and artist, edition and case aside', async () => {
    const client = http({
      data: [
        entry('Let It Be', 'The Beatles', 'https://www.deezer.com/album/1'),
        entry('Abbey Road', 'A Tribute Band', 'https://www.deezer.com/album/2'),
        entry('Abbey Road', 'The Beatles', 'https://www.deezer.com/album/3'),
      ],
    });
    expect(await deezerLink(client, target())).toBe('https://www.deezer.com/album/3');
    const [path, query] = client.getJson.mock.calls[0]!;
    expect(path).toBe('/search/album');
    expect(query.q).toBe('artist:"The Beatles" album:"Abbey Road (Remastered)"');
  });

  it("is nothing when no result is the work, or the address is not the service's", async () => {
    expect(
      await deezerLink(
        http({ data: [entry('Other', 'The Beatles', 'https://www.deezer.com/album/1')] }),
        target(),
      ),
    ).toBeNull();
    expect(
      await deezerLink(
        http({ data: [entry('Abbey Road', 'The Beatles', 'https://evil.test/album/1')] }),
        target(),
      ),
    ).toBeNull();
    expect(await deezerLink(http({}), target())).toBeNull();
  });

  it('searches a song as a track, and keeps quotes out of the query', async () => {
    const client = http({
      data: [entry('Come "Together"', 'The Beatles', 'https://www.deezer.com/track/9')],
    });
    const link = await deezerLink(client, target({ type: 'song', title: 'Come "Together"' }));
    expect(link).toBe('https://www.deezer.com/track/9');
    expect(client.getJson.mock.calls[0]![0]).toBe('/search/track');
    expect(client.getJson.mock.calls[0]![1].q).toBe('artist:"The Beatles" track:"Come Together"');
  });
});

describe("a streaming service's page for exactly this work, by its code", () => {
  it('looks an album up by its barcode and a song by its ISRC', async () => {
    const album = http({ id: 1, link: 'https://www.deezer.com/album/1' });
    expect(await deezerByCode(album, target({ barcode: '0602537824913' }))).toBe(
      'https://www.deezer.com/album/1',
    );
    expect(album.getJson.mock.calls[0]![0]).toBe('/album/upc:0602537824913');

    const song = http({ id: 9, link: 'https://www.deezer.com/track/9' });
    expect(await deezerByCode(song, target({ type: 'song', isrc: 'GBAYE0601690' }))).toBe(
      'https://www.deezer.com/track/9',
    );
    expect(song.getJson.mock.calls[0]![0]).toBe('/track/isrc:GBAYE0601690');
  });

  it('asks nothing when the work has no code, and is nothing for an answer with an error', async () => {
    const client = http({ link: 'https://www.deezer.com/album/1' });
    expect(await deezerByCode(client, target())).toBeNull();
    expect(
      await deezerByCode(client, target({ type: 'song', barcode: '0602537824913' })),
    ).toBeNull();
    expect(client.getJson).not.toHaveBeenCalled();
    expect(
      await deezerByCode(
        http({ error: { type: 'DataException', code: 800 } }),
        target({ barcode: '0602537824913' }),
      ),
    ).toBeNull();
  });

  it('is not an address outside the service', async () => {
    expect(
      await deezerByCode(
        http({ link: 'https://evil.test/album/1' }),
        target({ barcode: '0602537824913' }),
      ),
    ).toBeNull();
  });
});

describe('the music links of a work', () => {
  const deezer = (link: string | null) =>
    http({ data: link ? [entry('Abbey Road', 'The Beatles', link)] : [] });

  it('prefers the exact page by code, and only searches when the code finds nothing', async () => {
    const exact = http({ link: 'https://www.deezer.com/album/42' });
    const resolver = createMusicLinkResolver({ deezer: exact, songLink: null });
    const result = await resolver.links(target({ barcode: '0602537824913' }));
    expect(result.platforms).toEqual([{ id: 'deezer', url: 'https://www.deezer.com/album/42' }]);
    expect(exact.getJson).toHaveBeenCalledTimes(1);

    const missing = {
      getJson: vi.fn(async (path: string) =>
        path.startsWith('/album/upc:')
          ? { error: { code: 800 } }
          : { data: [entry('Abbey Road', 'The Beatles', 'https://www.deezer.com/album/3')] },
      ),
    } as unknown as ProviderHttpClient;
    const fallback = createMusicLinkResolver({ deezer: missing, songLink: null });
    expect((await fallback.links(target({ barcode: '0602537824913' }))).platforms).toEqual([
      { id: 'deezer', url: 'https://www.deezer.com/album/3' },
    ]);
  });

  it('adds the page at the other streaming service when it has credentials', async () => {
    const spotify: SpotifyClient = {
      find: vi.fn(async () => 'https://open.spotify.com/album/abc'),
    };
    const resolver = createMusicLinkResolver({
      deezer: deezer('https://www.deezer.com/album/3'),
      songLink: null,
      spotify,
    });
    const wanted = target({ barcode: '0602537824913' });
    const result = await resolver.links(wanted);
    expect(spotify.find).toHaveBeenCalledWith(wanted);
    expect(Object.fromEntries(result.platforms.map((p) => [p.id, p.url]))).toEqual({
      deezer: 'https://www.deezer.com/album/3',
      spotify: 'https://open.spotify.com/album/abc',
    });
  });

  it('keeps the others when the other streaming service fails', async () => {
    const spotify: SpotifyClient = {
      find: vi.fn(async () => {
        throw new Error('spotify search: HTTP 429');
      }),
    };
    const resolver = createMusicLinkResolver({
      deezer: deezer('https://www.deezer.com/album/3'),
      songLink: null,
      spotify,
    });
    expect((await resolver.links(target())).platforms).toEqual([
      { id: 'deezer', url: 'https://www.deezer.com/album/3' },
    ]);
  });

  it("has the store address from the import, and the streaming service's page", async () => {
    const resolver = createMusicLinkResolver({
      deezer: deezer('https://www.deezer.com/album/3'),
      songLink: null,
    });
    const result = await resolver.links(
      target({
        appleMusicId: '55',
        appleMusicUrl: 'https://music.apple.com/us/album/abbey-road/55?uo=4',
      }),
    );
    expect(result.platforms).toEqual([
      { id: 'appleMusic', url: 'https://music.apple.com/us/album/abbey-road/55?uo=4' },
      { id: 'deezer', url: 'https://www.deezer.com/album/3' },
    ]);
    expect(result.pageUrl).toBeNull();
  });

  it('builds the store address from the id for a work imported before the address was kept', async () => {
    const resolver = createMusicLinkResolver({ deezer: null, songLink: null });
    expect((await resolver.links(target({ appleMusicId: '55' }))).platforms).toEqual([
      { id: 'appleMusic', url: 'https://music.apple.com/us/album/55' },
    ]);
    expect((await resolver.links(target({ type: 'song', appleMusicId: '66' }))).platforms).toEqual([
      { id: 'appleMusic', url: 'https://music.apple.com/us/song/66' },
    ]);
    expect((await resolver.links(target())).platforms).toEqual([]);
  });

  it('takes every service from the link lookup when it has a key, and its links win', async () => {
    const songLink: SongLinkClient = {
      links: vi.fn(async () => ({
        pageUrl: 'https://song.link/a/55',
        platforms: [
          { id: 'spotify', url: 'https://open.spotify.com/album/1' },
          { id: 'itunes', url: 'https://music.apple.com/album/lookup/55' },
          { id: 'deezer', url: 'https://www.deezer.com/album/looked-up' },
        ],
      })),
    };
    const resolver = createMusicLinkResolver({
      deezer: deezer('https://www.deezer.com/album/3'),
      songLink,
    });
    const result = await resolver.links(target({ appleMusicId: '55' }));
    expect(songLink.links).toHaveBeenCalledWith('album', '55');
    expect(Object.fromEntries(result.platforms.map((p) => [p.id, p.url]))).toEqual({
      appleMusic: 'https://music.apple.com/album/lookup/55',
      deezer: 'https://www.deezer.com/album/looked-up',
      spotify: 'https://open.spotify.com/album/1',
    });
    expect(result.pageUrl).toBe('https://song.link/a/55');
  });

  it('does not lose what one source found when another fails', async () => {
    const failing = {
      getJson: vi.fn(async () => {
        throw new ProviderError('deezer', 'unavailable', 'down');
      }),
    } as unknown as ProviderHttpClient;
    const resolver = createMusicLinkResolver({ deezer: failing, songLink: null });
    const result = await resolver.links(target({ appleMusicId: '55' }));
    expect(result.platforms).toEqual([
      { id: 'appleMusic', url: 'https://music.apple.com/us/album/55' },
    ]);
  });

  it('throws only when everything that was asked failed and nothing was found', async () => {
    const failing = {
      getJson: vi.fn(async () => {
        throw new ProviderError('deezer', 'unavailable', 'down');
      }),
    } as unknown as ProviderHttpClient;
    const resolver = createMusicLinkResolver({ deezer: failing, songLink: null });
    await expect(resolver.links(target())).rejects.toThrow('down');
  });
});
