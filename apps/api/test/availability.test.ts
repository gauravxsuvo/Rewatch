import type { Availability } from '@rewatch/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AvailabilitySources } from '../src/modules/availability/service';
import type { StreamingLink, WatchProviders } from '../src/modules/catalog-import/types';
import type { MusicLinks, MusicTarget } from '../src/modules/availability/music-links';
import { useTestApp } from './support/app';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const watchProviders = vi.fn<(kind: 'film' | 'series', id: string) => Promise<WatchProviders>>();
const streamingLinks = vi.fn<(id: string) => Promise<StreamingLink[]>>();
const links = vi.fn<(target: MusicTarget) => Promise<MusicLinks>>();
const sources: AvailabilitySources = { watchProviders, streamingLinks, musicLinks: { links } };

const ctx = useTestApp({ availabilitySources: sources });
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

let counter = 0;
const tmdbId = () => String(900_000 + ++counter);

const provider = (id: number, name: string, logoPath: string | null = `/${name}.jpg`) => ({
  id: String(id),
  name,
  logoPath,
});
const offers = (partial: Partial<WatchProviders[string]>): WatchProviders[string] => ({
  link: null,
  stream: [],
  free: [],
  rent: [],
  buy: [],
  ...partial,
});

const WHERE: WatchProviders = {
  US: offers({
    link: 'https://example.test/watch/us',
    buy: [provider(10, 'Buyit')],
    stream: [provider(1, 'Streamy'), provider(2, 'Flix')],
    rent: [provider(11, 'Rentit')],
    free: [provider(20, 'Freebie')],
  }),
  IN: offers({ stream: [provider(3, 'Hotstar')] }),
  GB: offers({ rent: [provider(11, 'Rentit')] }),
};

beforeEach(() => {
  watchProviders.mockReset();
  streamingLinks.mockReset();
  links.mockReset();
});

async function filmOf(namespace = 'tmdb:movie'): Promise<{ id: string; external: string }> {
  const id = await works.film();
  const external = tmdbId();
  await sql(`INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, $2, $3)`, [
    id,
    namespace,
    external,
  ]);
  return { id, external };
}

const get = async (id: string, query = '') => {
  const res = await as(null).get(`/v1/media/${id}/availability${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Availability>();
};
const expire = (id: string) =>
  sql(
    `UPDATE media_availability SET expires_at = now() - interval '1 minute' WHERE media_id = $1`,
    [id],
  );

describe('where to watch', () => {
  it('offers a title in a country: what is paid for first, then free, rent and buy', async () => {
    const { id, external } = await filmOf();
    watchProviders.mockResolvedValue(WHERE);
    const result = await get(id, '?country=US');
    expect(watchProviders).toHaveBeenCalledWith('film', external);
    expect(result.mode).toBe('watch');
    expect(result.country).toBe('US');
    expect(result.countries).toEqual(['GB', 'IN', 'US']);
    expect(result.offers.map((group) => group.type)).toEqual(['stream', 'free', 'rent', 'buy']);
    expect(result.offers[0]!.providers).toEqual([
      {
        id: '1',
        name: 'Streamy',
        logoUrl: 'https://image.tmdb.org/t/p/w92/Streamy.jpg',
        url: null,
      },
      { id: '2', name: 'Flix', logoUrl: 'https://image.tmdb.org/t/p/w92/Flix.jpg', url: null },
    ]);
    expect(result.link).toBe('https://example.test/watch/us');
    // No data source is named in what the site shows (the policy pages say where it comes from).
    expect(JSON.stringify(result)).not.toMatch(/justwatch/i);
    expect(result).not.toHaveProperty('credit');
    expect(result.platforms).toEqual([]);
    expect(result.checkedAt).toBeTruthy();
  });

  it('answers for another country, and says plainly when a country has nothing', async () => {
    const { id } = await filmOf();
    watchProviders.mockResolvedValue(WHERE);
    expect((await get(id, '?country=in')).offers.map((group) => group.providers[0]!.name)).toEqual([
      'Hotstar',
    ]);
    const none = await get(id, '?country=FR');
    expect(none.country).toBe('FR');
    expect(none.offers).toEqual([]);
    expect(none.countries).toEqual(['GB', 'IN', 'US']);
  });

  it('leads each service to the service itself, never to the source`s own page', async () => {
    const id = await works.film({ title: 'Dune: Part Two', releaseYear: 2024 });
    await sql(`INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, $2, $3)`, [
      id,
      'tmdb:movie',
      tmdbId(),
    ]);
    watchProviders.mockResolvedValue({
      AU: offers({
        link: 'https://example.test/watch/au',
        stream: [provider(8, 'Netflix'), provider(134, 'Foxtel Now'), provider(9999, 'Some Local')],
        rent: [provider(2, 'Apple TV Store'), provider(1825, 'HBO Max Amazon Channel')],
      }),
    });
    const result = await get(id, '?country=AU');
    const byName = Object.fromEntries(
      result.offers.flatMap((group) => group.providers).map((entry) => [entry.name, entry.url]),
    );
    expect(byName).toEqual({
      // Its own search for the title, its front page, or nothing: a service we do not know.
      Netflix: 'https://www.netflix.com/search?q=Dune%3A%20Part%20Two',
      'Foxtel Now': 'https://www.foxtel.com.au',
      'Some Local': null,
      'Apple TV Store': 'https://tv.apple.com/au/search?term=Dune%3A%20Part%20Two',
      'HBO Max Amazon Channel': 'https://www.primevideo.com/search?phrase=Dune%3A%20Part%20Two',
    });
    expect(JSON.stringify(result.offers)).not.toContain('example.test');
    // The page with every offer stays what it is, for the link that says so.
    expect(result.link).toBe('https://example.test/watch/au');
  });

  it('chooses the United States, else the first country, when none is asked for', async () => {
    const a = await filmOf();
    watchProviders.mockResolvedValue(WHERE);
    expect((await get(a.id)).country).toBe('US');
    const b = await filmOf();
    watchProviders.mockResolvedValue({ IN: WHERE.IN!, GB: WHERE.GB! });
    expect((await get(b.id)).country).toBe('GB');
  });

  it('asks the source once a day for a title, however often the page is opened', async () => {
    const { id } = await filmOf();
    watchProviders.mockResolvedValue(WHERE);
    await get(id);
    await get(id, '?country=IN');
    await get(id, '?country=GB');
    expect(watchProviders).toHaveBeenCalledTimes(1);
    await expire(id);
    await get(id);
    expect(watchProviders).toHaveBeenCalledTimes(2);
  });

  it('serves what it knew when the source is down, and leaves the source alone for a while', async () => {
    const { id } = await filmOf();
    watchProviders.mockResolvedValueOnce(WHERE);
    await get(id);
    await expire(id);
    watchProviders.mockRejectedValue(new Error('down'));
    const stale = await get(id, '?country=US');
    expect(stale.offers.length).toBeGreaterThan(0);
    expect(watchProviders).toHaveBeenCalledTimes(2);
    await get(id);
    await get(id);
    expect(watchProviders).toHaveBeenCalledTimes(2);
  });

  it('is empty, not an error, when the source is down and nothing was kept', async () => {
    const { id } = await filmOf();
    watchProviders.mockRejectedValue(new Error('down'));
    const result = await get(id);
    expect(result).toMatchObject({ mode: 'watch', offers: [], countries: [] });
    await get(id);
    expect(watchProviders).toHaveBeenCalledTimes(1);
  });

  it('gives a season or an episode the answer of its series', async () => {
    const made = await works.series([1, 1]);
    const external = tmdbId();
    await sql(
      `INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, 'tmdb:tv', $2)`,
      [made.series, external],
    );
    watchProviders.mockResolvedValue(WHERE);
    const forSeries = await get(made.series, '?country=US');
    expect((await get(made.seasons[1]!, '?country=US')).offers).toEqual(forSeries.offers);
    expect((await get(made.episodes[0]![0]!, '?country=US')).offers).toEqual(forSeries.offers);
    expect(watchProviders).toHaveBeenCalledTimes(1);
    expect(watchProviders).toHaveBeenCalledWith('series', external);
  });

  it('lists where an anime streams when only its own site knows, with no country', async () => {
    const id = await works.film();
    await sql(
      `INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, 'anilist', '777')`,
      [id],
    );
    streamingLinks.mockResolvedValue([
      { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/x', icon: 'https://cdn.test/c.png' },
    ]);
    const result = await get(id);
    expect(streamingLinks).toHaveBeenCalledWith('777');
    expect(result.country).toBeNull();
    expect(result.offers).toEqual([
      {
        type: 'stream',
        providers: [
          {
            id: 'crunchyroll',
            name: 'Crunchyroll',
            logoUrl: 'https://cdn.test/c.png',
            url: 'https://www.crunchyroll.com/x',
          },
        ],
      },
    ]);
  });

  it('prefers the film database where a work is in both, and is empty where it is in neither', async () => {
    const { id } = await filmOf();
    await sql(
      `INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, 'anilist', '1')`,
      [id],
    );
    watchProviders.mockResolvedValue(WHERE);
    await get(id);
    expect(streamingLinks).not.toHaveBeenCalled();
    const bare = await works.film();
    expect(await get(bare)).toMatchObject({ mode: 'watch', offers: [], countries: [] });
  });

  it('follows a merge, and does not know an adult work or a stranger', async () => {
    const survivor = await filmOf();
    const duplicate = await works.film();
    await sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [duplicate, survivor.id]);
    watchProviders.mockResolvedValue(WHERE);
    expect((await get(duplicate)).countries).toEqual(['GB', 'IN', 'US']);

    const adult = await filmOf();
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult.id]);
    expect((await as(null).get(`/v1/media/${adult.id}/availability`)).statusCode).toBe(404);
    expect(
      (await as(null).get('/v1/media/00000000-0000-4000-8000-000000000000/availability'))
        .statusCode,
    ).toBe(404);
    expect((await as(null).get('/v1/media/not-an-id/availability')).statusCode).toBe(400);
  });

  it('refuses something that is not a country', async () => {
    const { id } = await filmOf();
    for (const bad of ['USA', 'U', '1', '']) {
      const res = await as(null).get(`/v1/media/${id}/availability?country=${bad}`);
      expect(res.statusCode, bad).toBe(400);
    }
  });
});

describe('where to listen', () => {
  const FOUND: MusicLinks = {
    pageUrl: 'https://song.link/a/1',
    platforms: [
      { id: 'spotify', url: 'https://open.spotify.com/album/1' },
      { id: 'appleMusic', url: 'https://music.apple.com/album/1' },
      { id: 'youtubeMusic', url: 'https://music.youtube.com/browse/1' },
    ],
  };
  const NOTHING: MusicLinks = { pageUrl: null, platforms: [] };

  async function albumWith(attributes: Record<string, string> = {}) {
    const made = await works.album(2);
    const artist = await works.person('Test Artist');
    await works.credit(made.album, artist, 'artist');
    await sql(`UPDATE media SET attributes = $2::jsonb, title = 'Test Album' WHERE id = $1`, [
      made.album,
      JSON.stringify(attributes),
    ]);
    return made;
  }

  it('links straight to the album where it is on a service, and searches the main ones where it is not', async () => {
    const made = await albumWith({
      appleMusicId: '555',
      appleMusicUrl: 'https://music.apple.com/us/album/test/555',
      barcode: '0602537824913',
    });
    links.mockResolvedValue(FOUND);
    const result = await get(made.album);
    expect(links).toHaveBeenCalledWith({
      type: 'album',
      title: 'Test Album',
      artist: 'Test Artist',
      appleMusicId: '555',
      appleMusicUrl: 'https://music.apple.com/us/album/test/555',
      barcode: '0602537824913',
      isrc: null,
    });
    expect(result.mode).toBe('listen');
    expect(result.platforms.map((platform) => [platform.id, platform.direct])).toEqual([
      ['spotify', true],
      ['appleMusic', true],
      ['youtubeMusic', true],
      ['deezer', false],
      ['tidal', false],
      ['amazonMusic', false],
    ]);
    expect(result.platforms[0]!.url).toBe('https://open.spotify.com/album/1');
    expect(result.platforms.find((platform) => platform.id === 'tidal')!.url).toBe(
      'https://tidal.com/search?q=Test%20Artist%20Test%20Album',
    );
    expect(result.link).toBe('https://song.link/a/1');
    // Kept for two weeks.
    await get(made.album);
    expect(links).toHaveBeenCalledTimes(1);
  });

  it('asks for a song as a song', async () => {
    const made = await albumWith();
    await sql(
      `UPDATE media SET attributes = '{"appleMusicId":"777","isrc":"GBAYE0601690"}'::jsonb WHERE id = $1`,
      [made.tracks[0]],
    );
    links.mockResolvedValue(FOUND);
    await get(made.tracks[0]!);
    expect(links).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'song',
        appleMusicId: '777',
        appleMusicUrl: null,
        barcode: null,
        isrc: 'GBAYE0601690',
      }),
    );
  });

  it('asks even for a work with no store id (a service can still have its own page), and searches what is not found', async () => {
    const without = await albumWith();
    links.mockResolvedValue(NOTHING);
    const all = await get(without.album);
    expect(links).toHaveBeenCalledWith(expect.objectContaining({ appleMusicId: null }));
    expect(all.platforms).toHaveLength(6);
    expect(all.platforms.every((platform) => !platform.direct)).toBe(true);
    expect(all.platforms[0]!.url).toBe(
      'https://open.spotify.com/search/Test%20Artist%20Test%20Album',
    );
  });

  it('only searches when the lookup fails, and leaves the lookup alone for a while', async () => {
    const failing = await albumWith({ appleMusicId: '888' });
    links.mockRejectedValue(new Error('down'));
    expect((await get(failing.album)).platforms.every((platform) => !platform.direct)).toBe(true);
    await get(failing.album);
    expect(links).toHaveBeenCalledTimes(1);
  });
});
