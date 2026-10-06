import { describe, expect, it, vi } from 'vitest';
import type { MusicTarget } from './music-links';
import { createSpotifyClient } from './spotify';

const album: MusicTarget = {
  type: 'album',
  title: 'Abbey Road (Remastered)',
  artist: 'The Beatles',
  appleMusicId: null,
  appleMusicUrl: null,
  barcode: '0602537824913',
  isrc: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake of the two addresses the client calls: the token and the search. */
function fakeSpotify(search: (url: URL) => Response) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    if (url.host === 'accounts.spotify.com') return json({ access_token: 'tok', expires_in: 3600 });
    return search(url);
  });
}

const item = (name: string, artist: string, link: string) => ({
  name,
  artists: [{ name: artist }],
  external_urls: { spotify: link },
});

describe('the streaming service client', () => {
  it('finds an album by its barcode, with a token from the client credentials', async () => {
    const fetchImpl = fakeSpotify(() =>
      json({ albums: { items: [item('Whatever', 'Anyone', 'https://open.spotify.com/album/1')] } }),
    );
    const client = createSpotifyClient({ clientId: 'id', clientSecret: 'secret', fetchImpl });
    expect(await client.find(album)).toBe('https://open.spotify.com/album/1');

    const [tokenUrl, tokenInit] = fetchImpl.mock.calls[0]!;
    expect(String(tokenUrl)).toBe('https://accounts.spotify.com/api/token');
    expect((tokenInit?.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from('id:secret').toString('base64')}`,
    );
    const searchUrl = fetchImpl.mock.calls[1]![0] as URL;
    expect(searchUrl.searchParams.get('q')).toBe('upc:0602537824913');
    expect(searchUrl.searchParams.get('type')).toBe('album');
  });

  it('finds a song by its ISRC as a track', async () => {
    const fetchImpl = fakeSpotify(() =>
      json({
        tracks: {
          items: [item('Come Together', 'The Beatles', 'https://open.spotify.com/track/9')],
        },
      }),
    );
    const client = createSpotifyClient({ clientId: 'id', clientSecret: 'secret', fetchImpl });
    const link = await client.find({
      ...album,
      type: 'song',
      title: 'Come Together',
      barcode: null,
      isrc: 'GBAYE0601690',
    });
    expect(link).toBe('https://open.spotify.com/track/9');
    const searchUrl = fetchImpl.mock.calls[1]![0] as URL;
    expect(searchUrl.searchParams.get('q')).toBe('isrc:GBAYE0601690');
    expect(searchUrl.searchParams.get('type')).toBe('track');
  });

  it('searches by title and artist when the code finds nothing, and takes only the same work', async () => {
    const fetchImpl = fakeSpotify((url) =>
      url.searchParams.get('q')!.startsWith('upc:')
        ? json({ albums: { items: [] } })
        : json({
            albums: {
              items: [
                item('Abbey Road', 'A Tribute Band', 'https://open.spotify.com/album/2'),
                item('Let It Be', 'The Beatles', 'https://open.spotify.com/album/3'),
                item('Abbey Road', 'The Beatles', 'https://open.spotify.com/album/4'),
              ],
            },
          }),
    );
    const client = createSpotifyClient({ clientId: 'id', clientSecret: 'secret', fetchImpl });
    expect(await client.find(album)).toBe('https://open.spotify.com/album/4');
    const searchUrl = fetchImpl.mock.calls[2]![0] as URL;
    expect(searchUrl.searchParams.get('q')).toBe(
      'album:"Abbey Road (Remastered)" artist:"The Beatles"',
    );
  });

  it('is nothing for a work with no artist and no code, or when no result is the work', async () => {
    const fetchImpl = fakeSpotify(() =>
      json({
        albums: { items: [item('Other', 'The Beatles', 'https://open.spotify.com/album/5')] },
      }),
    );
    const client = createSpotifyClient({ clientId: 'id', clientSecret: 'secret', fetchImpl });
    expect(await client.find({ ...album, barcode: null, artist: null })).toBeNull();
    expect(await client.find({ ...album, barcode: null })).toBeNull();
  });

  it('is nothing for an address outside the service', async () => {
    const fetchImpl = fakeSpotify(() =>
      json({ albums: { items: [item('Abbey Road', 'The Beatles', 'https://evil.test/album/1')] } }),
    );
    const client = createSpotifyClient({ clientId: 'id', clientSecret: 'secret', fetchImpl });
    expect(await client.find(album)).toBeNull();
  });

  it('keeps the token until it nearly expires, then asks for a new one', async () => {
    let clock = 0;
    const fetchImpl = fakeSpotify(() => json({ albums: { items: [] } }));
    const client = createSpotifyClient({
      clientId: 'id',
      clientSecret: 'secret',
      fetchImpl,
      now: () => clock,
    });
    const tokens = () =>
      fetchImpl.mock.calls.filter(([url]) => String(url).includes('accounts.spotify.com')).length;
    await client.find(album);
    await client.find(album);
    expect(tokens()).toBe(1);
    clock = 3600 * 1000;
    await client.find(album);
    expect(tokens()).toBe(2);
  });

  it('throws when the token or the search is refused, so the page can show what it has', async () => {
    const refused = vi.fn(async () => json({ error: 'invalid_client' }, 400));
    await expect(
      createSpotifyClient({ clientId: 'id', clientSecret: 'bad', fetchImpl: refused }).find(album),
    ).rejects.toThrow('spotify token: HTTP 400');

    const limited = fakeSpotify(() => json({}, 429));
    await expect(
      createSpotifyClient({ clientId: 'id', clientSecret: 'secret', fetchImpl: limited }).find(
        album,
      ),
    ).rejects.toThrow('spotify search: HTTP 429');
  });

  it('asks for a new token after the service says the old one is no good', async () => {
    let answers = 0;
    const fetchImpl = fakeSpotify(() =>
      answers++ === 0 ? json({}, 401) : json({ albums: { items: [] } }),
    );
    const client = createSpotifyClient({ clientId: 'id', clientSecret: 'secret', fetchImpl });
    await expect(client.find(album)).rejects.toThrow('HTTP 401');
    await client.find(album);
    const tokens = fetchImpl.mock.calls.filter(([url]) =>
      String(url).includes('accounts.spotify.com'),
    ).length;
    expect(tokens).toBe(2);
  });
});
