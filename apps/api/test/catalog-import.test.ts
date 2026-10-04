import { describe, expect, it } from 'vitest';
import { JobName } from '../src/jobs/types';
import { ProviderHttpClient } from '../src/modules/catalog-import/http';
import { AniListProvider } from '../src/modules/catalog-import/providers/anilist';
import { MusicBrainzProvider } from '../src/modules/catalog-import/providers/musicbrainz';
import { TmdbProvider } from '../src/modules/catalog-import/providers/tmdb';
import type { ProviderRegistry } from '../src/modules/catalog-import/registry';
import type { NormalizedMedia } from '../src/modules/catalog-import/types';
import { TEST_ORIGIN, useTestApp } from './support/app';
import { browser, signup } from './support/auth';
import { cannedFetch, mediaId, providerFixture, seedCatalog } from './support/catalog';

const MB_GROUP = 'b1392450-e666-3926-a536-22c65f834433';

/** Provider responses can be swapped per test (e.g. to simulate an outage). */
let tmdbOutage = false;
const tmdb = cannedFetch({
  'GET /3/movie/157336': providerFixture('tmdb-movie-157336'),
  'GET /3/tv/30991': providerFixture('tmdb-tv-30991'),
  'GET /3/tv/30991/season/0': providerFixture('tmdb-tv-30991-season-0'),
  'GET /3/tv/30991/season/1': providerFixture('tmdb-tv-30991-season-1'),
});
const musicbrainz = cannedFetch({
  [`GET /ws/2/release-group/${MB_GROUP}`]: providerFixture('musicbrainz-release-group'),
  'GET /ws/2/release/11111111-2222-4333-8444-555555555501': providerFixture('musicbrainz-release'),
});
const anilistFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
  const { variables } = JSON.parse(String(init?.body)) as { variables: { id: number } };
  const name = `anilist-${variables.id}`;
  return ['anilist-1', 'anilist-199'].includes(name)
    ? new Response(JSON.stringify(providerFixture(name)), { status: 200 })
    : new Response(JSON.stringify({ data: { Media: null }, errors: [{ status: 404 }] }), {
        status: 404,
      });
}) as typeof fetch;

const client = (provider: string, impl: typeof fetch) =>
  new ProviderHttpClient({
    provider,
    baseUrl: 'https://provider.test',
    ratePerSecond: 1000,
    burst: 1000,
    retries: 0,
    fetch: impl,
  });

const providers: ProviderRegistry = new Map();
providers.set(
  'tmdb',
  new TmdbProvider(
    client('tmdb', ((input, init) =>
      tmdbOutage
        ? Promise.resolve(new Response('', { status: 503 }))
        : tmdb.fetch(input, init)) as typeof fetch),
  ),
);
providers.set('anilist', new AniListProvider(client('anilist', anilistFetch)));
providers.set('musicbrainz', new MusicBrainzProvider(client('musicbrainz', musicbrainz.fetch)));

const ctx = useTestApp({ providers });

const sql = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) =>
  ctx()
    .database.pool.query<R>(text, params)
    .then((r) => r.rows);
const catalog = () => ctx().app.services.catalogImport;

/** A minimal normalised work for direct importer tests. */
function work(
  overrides: Partial<NormalizedMedia> & Pick<NormalizedMedia, 'kind' | 'title'>,
): NormalizedMedia {
  return {
    externalIds: [
      { namespace: `fixture:${overrides.kind}`, id: `${overrides.title}-${Math.random()}` },
    ],
    genres: [],
    credits: [],
    children: [],
    relations: [],
    ...overrides,
  };
}

describe('fixture seed', () => {
  it('loads the catalog and is idempotent', async () => {
    const first = await seedCatalog(ctx);
    expect(first.created).toBe(first.works);
    const snapshot = async () => ({
      media: await sql('SELECT id, kind, slug, title FROM media ORDER BY id'),
      people: await sql('SELECT id, slug FROM people ORDER BY id'),
      credits: await sql<{ n: number }>('SELECT count(*)::int AS n FROM media_credits'),
      ids: await sql<{ n: number }>('SELECT count(*)::int AS n FROM external_ids'),
      relations: await sql(
        'SELECT from_media_id, type, to_media_id FROM media_relations ORDER BY 1, 2',
      ),
    });
    const before = await snapshot();
    const second = await seedCatalog(ctx);
    expect(second.created).toBe(0);
    expect(await snapshot()).toEqual(before);
    expect(before.relations).toHaveLength(3);
  });
});

describe('cross-provider deduplication', () => {
  it('merges a TMDB film into the seeded one through shared ids, and shares people', async () => {
    await seedCatalog(ctx);
    const id = await mediaId(ctx, 'film', 'interstellar');
    const outcome = await catalog().importFromProvider('tmdb', 'film', '157336');
    expect(outcome).toMatchObject({ status: 'imported', mediaId: id, created: false });
    expect(
      await sql('SELECT count(*)::int AS n FROM media WHERE kind = $1 AND title = $2', [
        'film',
        'Interstellar',
      ]),
    ).toEqual([{ n: 1 }]);

    // The same person credited by two providers is one person, holding both ids.
    const people = await sql<{ id: string; namespaces: string[] }>(
      `SELECT p.id, array_agg(e.namespace ORDER BY e.namespace) AS namespaces
       FROM people p JOIN external_ids e ON e.person_id = p.id
       WHERE p.name = 'Matthew McConaughey' GROUP BY p.id`,
    );
    expect(people).toEqual([
      { id: expect.any(String), namespaces: ['fixture:person', 'tmdb:person'] },
    ]);

    // Fixture values TMDB also supplies are updated; nothing is erased.
    const [row] = await sql(
      'SELECT release_date::text, poster_url, tagline FROM media WHERE id = $1',
      [id],
    );
    expect(row).toEqual({
      release_date: '2014-11-05',
      poster_url: 'https://image.tmdb.org/t/p/w500/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg',
      tagline: 'Mankind was born on Earth. It was never meant to die here.',
    });
  });

  it('matches a MusicBrainz album without shared ids by title and year', async () => {
    await seedCatalog(ctx);
    const id = await mediaId(ctx, 'album', 'ok-computer');
    const outcome = await catalog().importFromProvider('musicbrainz', 'album', MB_GROUP);
    expect(outcome).toMatchObject({ status: 'imported', mediaId: id, created: false });
    // Tracks are matched by position, not duplicated.
    expect(await sql('SELECT count(*)::int AS n FROM media WHERE parent_id = $1', [id])).toEqual([
      { n: 12 },
    ]);
    // Radiohead is recognised by MBID; the featured guest is a new person.
    expect(await sql(`SELECT count(*)::int AS n FROM people WHERE name = 'Radiohead'`)).toEqual([
      { n: 1 },
    ]);
    const [featured] = await sql(
      `SELECT c.role, m.title FROM media_credits c JOIN people p ON p.id = c.person_id
       JOIN media m ON m.id = c.media_id WHERE p.name = 'Guest Singer'`,
    );
    expect(featured).toEqual({ role: 'featured_artist', title: 'Subterranean Homesick Alien' });
  });

  it('merges a TMDB series, adding the specials season and keeping episodes', async () => {
    await seedCatalog(ctx);
    const id = await mediaId(ctx, 'series', 'cowboy-bebop');
    await catalog().importFromProvider('tmdb', 'series', '30991');
    const seasons = await sql<{ position: number; title: string; child_count: number }>(
      'SELECT position, title, child_count FROM media WHERE parent_id = $1 ORDER BY position',
      [id],
    );
    expect(seasons).toEqual([
      { position: 0, title: 'Specials', child_count: 1 },
      { position: 1, title: 'Season 1', child_count: 26 },
    ]);
    expect(await sql('SELECT child_count FROM media WHERE id = $1', [id])).toEqual([
      { child_count: 2 },
    ]);
  });

  it('never lets AniList placeholder titles overwrite real episode titles', async () => {
    await seedCatalog(ctx);
    const id = await mediaId(ctx, 'series', 'cowboy-bebop');
    const outcome = await catalog().importFromProvider('anilist', 'series', '1');
    expect(outcome).toMatchObject({ status: 'imported', mediaId: id, created: false });
    const [episode] = await sql(
      `SELECT e.title FROM media e JOIN media s ON s.id = e.parent_id
       WHERE s.parent_id = $1 AND s.position = 1 AND e.position = 1`,
      [id],
    );
    expect(episode).toEqual({ title: 'Asteroid Blues' });
    // Yoko Kanno is credited by both sources on the series: one person.
    expect(await sql(`SELECT count(*)::int AS n FROM people WHERE name = 'Yoko Kanno'`)).toEqual([
      { n: 1 },
    ]);
  });

  it('does not merge on an ambiguous or same-provider title match', async () => {
    const importer = catalog().importer;
    const a = await importer.importMedia(
      work({ kind: 'film', title: 'Twin Title', releaseYear: 1990 }),
      'fixture',
    );
    const b = await importer.importMedia(
      work({ kind: 'film', title: 'Twin Title', releaseYear: 1990 }),
      'fixture',
    );
    expect(b.mediaId).not.toBe(a.mediaId); // same provider prefix: different works
    const c = await importer.importMedia(
      work({
        kind: 'film',
        title: 'Twin Title',
        releaseYear: 1990,
        externalIds: [{ namespace: 'tmdb:movie', id: '987654' }],
      }),
      'tmdb',
    );
    expect([a.mediaId, b.mediaId]).not.toContain(c.mediaId); // two candidates: ambiguous
  });
});

describe('importer', () => {
  it('assigns readable slugs and resolves collisions', async () => {
    const importer = catalog().importer;
    const slugOf = async (id: string) =>
      (await sql<{ slug: string }>('SELECT slug FROM media WHERE id = $1', [id]))[0]!.slug;
    const s1 = await importer.importMedia(
      work({ kind: 'film', title: 'Solaris', releaseYear: 1972 }),
      'fixture',
    );
    const s2 = await importer.importMedia(
      work({ kind: 'film', title: 'Solaris', releaseYear: 2002 }),
      'fixture',
    );
    const s3 = await importer.importMedia(
      work({ kind: 'film', title: 'Solaris', releaseYear: 2002 }),
      'fixture',
    );
    expect([await slugOf(s1.mediaId), await slugOf(s2.mediaId), await slugOf(s3.mediaId)]).toEqual([
      'solaris',
      'solaris-2002',
      'solaris-2002-2',
    ]);
    const untitled = await importer.importMedia(
      work({ kind: 'film', title: '千と千尋', releaseYear: 2001 }),
      'fixture',
    );
    expect(await slugOf(untitled.mediaId)).toBe('film-2001');
  });

  it('gives same-named tracks distinct slugs using the artist', async () => {
    await seedCatalog(ctx);
    const artist = {
      kind: 'person' as const,
      name: 'Other Artist',
      externalIds: [{ namespace: 'fixture:person', id: 'other-artist' }],
    };
    await catalog().importer.importMedia(
      work({
        kind: 'album',
        title: 'Another Album',
        releaseYear: 2020,
        credits: [{ person: artist, role: 'artist', isPrimary: true }],
        children: [work({ kind: 'track', title: 'Solo', position: 1 })],
      }),
      'fixture',
    );
    const slugs = await sql<{ slug: string }>(
      `SELECT slug FROM media WHERE kind = 'track' AND title = 'Solo' ORDER BY slug`,
    );
    expect(slugs.map((r) => r.slug)).toEqual(['solo', 'solo-other-artist']);
  });

  it('never erases a value because a provider omitted it', async () => {
    const importer = catalog().importer;
    const ref = [{ namespace: 'fixture:film', id: 'erase-test' }];
    const { mediaId: id } = await importer.importMedia(
      work({
        kind: 'film',
        title: 'Keep Me',
        releaseYear: 2001,
        externalIds: ref,
        overview: 'Kept.',
        genres: ['drama'],
      }),
      'fixture',
    );
    await importer.importMedia(
      work({ kind: 'film', title: 'Keep Me', releaseYear: 2001, externalIds: ref, overview: null }),
      'fixture',
    );
    expect(await sql('SELECT overview FROM media WHERE id = $1', [id])).toEqual([
      { overview: 'Kept.' },
    ]);
  });

  it('serialises concurrent imports of the same work into one row', async () => {
    const importer = catalog().importer;
    const item = work({ kind: 'film', title: 'Race Condition', releaseYear: 2010 });
    const results = await Promise.all([
      importer.importMedia(item, 'fixture'),
      importer.importMedia(item, 'fixture'),
    ]);
    expect(results[0].mediaId).toBe(results[1].mediaId);
    expect(results.map((r) => r.created).sort()).toEqual([false, true]);
  });
});

describe('provider failures', () => {
  it('throws a retryable error while a provider is down (the job retries)', async () => {
    tmdbOutage = true;
    try {
      await expect(catalog().importFromProvider('tmdb', 'film', '157336')).rejects.toMatchObject({
        name: 'ProviderError',
        retryable: true,
      });
    } finally {
      tmdbOutage = false;
    }
  });

  it('skips permanent failures instead of retrying forever', async () => {
    expect(await catalog().importFromProvider('tmdb', 'film', '1')).toEqual({
      status: 'skipped',
      reason: 'not_found',
    });
    expect(await catalog().importFromProvider('anilist', 'series', '424242')).toEqual({
      status: 'skipped',
      reason: 'not_found',
    });
    expect(await catalog().importFromProvider('anilist', 'series', '199')).toEqual({
      status: 'skipped',
      reason: 'unsupported',
    }); // 199 is a film
    expect(await catalog().importFromProvider('fixture', 'film', 'arrival')).toEqual({
      status: 'skipped',
      reason: 'unsupported',
    }); // not enabled in this app
  });
});

describe('POST /v1/admin/catalog/import', () => {
  const body = { provider: 'tmdb', kind: 'film', externalId: '157336' };
  const post = (headers: Record<string, string>, payload: Record<string, string> = body) =>
    ctx().app.inject({ method: 'POST', url: '/v1/admin/catalog/import', headers, payload });

  it('is for moderators only', async () => {
    expect((await post({ origin: TEST_ORIGIN })).statusCode).toBe(401);
    const user = await signup(ctx().app);
    expect((await post(browser(user.cookie))).json().error.code).toBe('forbidden');
  });

  it('queues an import that the worker performs', async () => {
    const moderator = await signup(ctx().app);
    await sql(`UPDATE users SET role = 'moderator' WHERE id = $1`, [moderator.id]);
    const res = await post(browser(moderator.cookie));
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ queued: true });
    expect(ctx().jobs.pending.at(-1)).toEqual({ name: JobName.CatalogImport, data: body });
    await ctx().jobs.drain();
    expect(
      await sql(
        `SELECT count(*)::int AS n FROM external_ids WHERE namespace = 'tmdb:movie' AND external_id = '157336'`,
      ),
    ).toEqual([{ n: 1 }]);
    expect(
      await sql(
        `SELECT metadata FROM audit_log WHERE action = 'catalog.import_requested' AND actor_id = $1`,
        [moderator.id],
      ),
    ).toEqual([{ metadata: body }]);
  });

  it('rejects disabled providers and unsupported kinds', async () => {
    const moderator = await signup(ctx().app);
    await sql(`UPDATE users SET role = 'moderator' WHERE id = $1`, [moderator.id]);
    const disabled = await post(browser(moderator.cookie), { ...body, provider: 'fixture' });
    expect(disabled.statusCode).toBe(400);
    expect(disabled.json().error.code).toBe('provider_disabled');
    const unsupported = await post(browser(moderator.cookie), { ...body, provider: 'musicbrainz' });
    expect(unsupported.json().error.code).toBe('unsupported_kind');
    const invalid = await post(browser(moderator.cookie), { ...body, externalId: '../etc' });
    expect(invalid.json().error.code).toBe('validation_failed');
  });
});

describe('scheduled refresh', () => {
  it('re-imports stale works from network providers and prunes the fetch log', async () => {
    await seedCatalog(ctx);
    const id = await mediaId(ctx, 'film', 'arrival');
    await sql(`UPDATE media SET metadata_refreshed_at = now() - interval '45 days' WHERE id = $1`, [
      id,
    ]);
    await sql(
      `INSERT INTO provider_fetches (provider, request_key, status, fetched_at) VALUES ('tmdb', 'GET /old', 200, now() - interval '8 days')`,
    );
    ctx().jobs.pending.length = 0;

    const queued = await catalog().refreshStale();
    expect(queued).toBe(1);
    expect(ctx().jobs.pending).toEqual([
      {
        name: JobName.CatalogImport,
        data: { provider: 'tmdb', kind: 'film', externalId: '329865' },
      },
    ]);
    ctx().jobs.pending.length = 0;
    expect(
      await sql(`SELECT count(*)::int AS n FROM provider_fetches WHERE request_key = 'GET /old'`),
    ).toEqual([{ n: 0 }]);
  });
});
