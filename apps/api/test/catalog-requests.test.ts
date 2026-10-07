import type { CatalogLookup, CatalogRequest } from '@rewatch/contracts';
import { CATALOG_REQUESTS_PER_HOUR } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import type { ProviderRegistry } from '../src/modules/catalog-import/registry';
import { FixtureProvider } from '../src/modules/catalog-import/providers/fixture';
import {
  ProviderError,
  type MediaProvider,
  type NormalizedMedia,
  type ProviderHit,
} from '../src/modules/catalog-import/types';
import { fold } from '../src/modules/search/query';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';

/** A provider the test controls: what it finds, what fetching does, whether it is up. */
class FakeProvider implements MediaProvider {
  readonly id = 'tmdb' as const;
  readonly kinds = ['film', 'series'] as const;
  hits: ProviderHit[] = [];
  searches = 0;
  fetches: string[] = [];
  down = false;
  /** Ids whose fetch fails for good, or with a transient error. */
  missing = new Set<string>();
  flaky = new Set<string>();

  async search(kind: 'film' | 'series' | 'album', query: string, limit: number) {
    this.searches += 1;
    if (this.down) throw new ProviderError('tmdb', 'unavailable', 'down');
    const words = fold(query).split(/\s+/);
    return this.hits
      .filter((hit) => hit.kind === kind && words.every((word) => fold(hit.title).includes(word)))
      .slice(0, limit);
  }

  async fetchMedia(
    kind: 'film' | 'series' | 'album',
    externalId: string,
  ): Promise<NormalizedMedia> {
    this.fetches.push(externalId);
    if (this.missing.has(externalId)) throw new ProviderError('tmdb', 'not_found', 'no such work');
    if (this.flaky.has(externalId)) throw new ProviderError('tmdb', 'unavailable', 'try later');
    const hit = this.hits.find((candidate) => candidate.externalId === externalId);
    return {
      kind,
      externalIds: [{ namespace: kind === 'film' ? 'tmdb:movie' : 'tmdb:tv', id: externalId }],
      title: hit?.title ?? `Imported ${externalId}`,
      releaseYear: hit?.year ?? 2020,
      genres: [],
      credits: [],
      children: [],
      relations: [],
    };
  }
}

const fake = new FakeProvider();
const providers: ProviderRegistry = new Map();
providers.set('tmdb', fake);
providers.set('fixture', new FixtureProvider());

const ctx = useTestApp({ providers });
const as = clientFor(ctx);
const sql = sqlFor(ctx);

let counter = 0;
const word = () => `zk${++counter}x${process.pid % 1000}`;
const hit = (title: string, externalId: string, year = 2020): ProviderHit => ({
  kind: 'film',
  externalId,
  title,
  year,
  posterUrl: null,
  byline: null,
  overview: null,
});

const lookup = async (user: SignedUpUser | null, q: string, kind = 'film') =>
  as(user).get(`/v1/catalog/lookup?q=${encodeURIComponent(q)}&kind=${kind}`);
const lookupOk = async (user: SignedUpUser, q: string, kind = 'film') => {
  const res = await lookup(user, q, kind);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<CatalogLookup>();
};
const ask = (user: SignedUpUser | null, body: unknown) =>
  as(user).post('/v1/catalog/requests', body);
const askOk = async (user: SignedUpUser, externalId: string, status = 202) => {
  const res = await ask(user, { provider: 'tmdb', kind: 'film', externalId });
  expect(res.statusCode, res.body).toBe(status);
  return res.json<CatalogRequest>();
};
const status = async (user: SignedUpUser, id: string) => {
  const res = await as(user).get(`/v1/catalog/requests/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<CatalogRequest>();
};

describe('catalog lookup (other sources)', () => {
  it('needs an account and a valid kind', async () => {
    const w = word();
    expect((await lookup(null, w)).statusCode).toBe(401);
    const user = await signup(ctx().app);
    expect((await lookup(user, 'x', 'film')).statusCode).toBe(400);
    expect((await lookup(user, w, 'track')).statusCode).toBe(400);
    expect((await as(user).get('/v1/catalog/lookup?q=abc')).statusCode).toBe(400);
  });

  it('lists what the providers have, and marks what is already in the catalog', async () => {
    const w = word();
    const user = await signup(ctx().app);
    fake.hits = [hit(`${w} Alpha`, `${w}-1`, 2019), hit(`${w} Beta`, `${w}-2`, 2021)];
    const first = await lookupOk(user, w);
    expect(first.unavailable).toEqual([]);
    expect(first.items.map((item) => item.title)).toEqual([`${w} Alpha`, `${w} Beta`]);
    expect(first.items.every((item) => item.inCatalog === null)).toBe(true);
    expect(first.items[0]).toMatchObject({ provider: 'tmdb', kind: 'film', externalId: `${w}-1` });

    const request = await askOk(user, `${w}-1`);
    await ctx().jobs.drain();
    expect((await status(user, request.id!)).status).toBe('ready');

    // Cached answers are served again, but whether a work is in the catalog is read fresh.
    const second = await lookupOk(user, w);
    expect(second.items.find((item) => item.externalId === `${w}-1`)?.inCatalog).toMatchObject({
      kind: 'film',
    });
    expect(second.items.find((item) => item.externalId === `${w}-2`)?.inCatalog).toBeNull();
  });

  it('can ask for every kind at once, in one request', async () => {
    const w = word();
    const user = await signup(ctx().app);
    fake.hits = [
      hit(`${w} Delta`, `${w}-1`, 2018),
      { ...hit(`${w} Delta Show`, `${w}-2`, 2019), kind: 'series' },
    ];
    const before = fake.searches;
    const res = await as(user).get(`/v1/catalog/lookup?q=${encodeURIComponent(w)}&kind=all`);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json<CatalogLookup>();
    expect(body.items.map((item) => `${item.kind}:${item.title}`)).toEqual([
      `film:${w} Delta`,
      `series:${w} Delta Show`,
    ]);
    expect(body.unavailable).toEqual([]);
    // One film search and one series search, for one request.
    expect(fake.searches - before).toBe(2);
  });

  it('asks each provider once for the same typing, whatever the spacing and case', async () => {
    const w = word();
    const user = await signup(ctx().app);
    fake.hits = [hit(`${w} Gamma`, `${w}-1`)];
    const before = fake.searches;
    await lookupOk(user, `${w} gamma`);
    await lookupOk(user, `  ${w.toUpperCase()}   Gamma `);
    expect(fake.searches - before).toBe(1);
    await lookupOk(user, `${w} gam`);
    expect(fake.searches - before).toBe(2);
  });

  it('reports a provider that is down and still answers from the others, without caching it', async () => {
    const user = await signup(ctx().app);
    const w = word();
    fake.hits = [hit(`${w} Delta`, `${w}-1`)];
    fake.down = true;
    try {
      const result = await lookupOk(user, w);
      expect(result.unavailable).toEqual(['tmdb']);
    } finally {
      fake.down = false;
    }
    const recovered = await lookupOk(user, w);
    expect(recovered.unavailable).toEqual([]);
    expect(recovered.items).toHaveLength(1);
  });

  it('shows one entry when two providers have the same title and year', async () => {
    const user = await signup(ctx().app);
    // The offline catalog has Arrival (2016); the fake has it too.
    fake.hits = [hit('Arrival', 'tmdb-arrival', 2016)];
    const result = await lookupOk(user, 'arrival');
    const arrivals = result.items.filter((item) => item.title === 'Arrival' && item.year === 2016);
    expect(arrivals).toHaveLength(1);
    expect(arrivals[0]!.provider).toBe('tmdb');
  });

  it('can search albums, which only some providers hold', async () => {
    const user = await signup(ctx().app);
    const result = await lookupOk(user, 'ok computer', 'album');
    expect(result.items.every((item) => item.kind === 'album')).toBe(true);
    expect(result.items.every((item) => item.match === 'title')).toBe(true);
  });

  it('finds songs by their title or their artist, each offered as the album it comes with', async () => {
    const user = await signup(ctx().app);
    const result = await lookupOk(user, 'karma police radiohead', 'song');
    expect(result.items).toEqual([
      expect.objectContaining({
        provider: 'fixture',
        // What adding it brings in is the album.
        kind: 'album',
        match: 'song',
        title: 'Karma Police',
        byline: 'Radiohead',
        overview: 'From the album “OK Computer”',
        inCatalog: null,
      }),
    ]);
    // A song is not found by words that are in neither its title nor its artist.
    expect((await lookupOk(user, 'karma police zzzq', 'song')).items).toEqual([]);
  });

  it('finds the records of an artist by name, not the albums that merely share a word', async () => {
    const user = await signup(ctx().app);
    const result = await lookupOk(user, 'radiohead', 'artist');
    expect(result.items.map((item) => item.title).sort()).toEqual(['In Rainbows', 'OK Computer']);
    expect(result.items.every((item) => item.match === 'artist' && item.kind === 'album')).toBe(
      true,
    );
    expect(result.items.every((item) => item.byline === 'Radiohead')).toBe(true);
    // As a title it is no album here: the title search is for titles.
    expect((await lookupOk(user, 'radiohead', 'album')).items).toEqual([]);
  });

  it('asks for songs and artists with everything else, and tells them apart', async () => {
    const user = await signup(ctx().app);
    const res = await as(user).get(`/v1/catalog/lookup?q=radiohead&kind=all`);
    expect(res.statusCode, res.body).toBe(200);
    const matches = res.json<CatalogLookup>().items.map((item) => item.match);
    expect(matches).toContain('artist');
    expect(matches).not.toContain('title');
  });

  it('adds the album when a song is asked for, and then knows the song is in the catalog', async () => {
    const user = await signup(ctx().app);
    const before = (await lookupOk(user, 'paranoid android radiohead', 'song')).items[0]!;
    expect(before).toMatchObject({ title: 'Paranoid Android', inCatalog: null });
    const res = await ask(user, {
      provider: before.provider,
      kind: before.kind,
      externalId: before.externalId,
    });
    expect(res.statusCode, res.body).toBe(202);
    await ctx().jobs.drain();
    const after = (await lookupOk(user, 'paranoid android radiohead', 'song')).items[0]!;
    expect(after.inCatalog).toMatchObject({ kind: 'album', slug: expect.any(String) });
  });
});

describe('asking for a work to be added', () => {
  it('queues an import, tells how it goes, and lets only the requester follow it', async () => {
    const w = word();
    const user = await signup(ctx().app);
    const other = await signup(ctx().app);
    fake.hits = [hit(`${w} Epsilon`, `${w}-1`, 2018)];
    const request = await askOk(user, `${w}-1`);
    expect(request).toMatchObject({ status: 'queued', address: null });
    expect((await status(user, request.id!)).status).toBe('queued');
    expect((await as(other).get(`/v1/catalog/requests/${request.id}`)).statusCode).toBe(404);
    expect((await as(null).get(`/v1/catalog/requests/${request.id}`)).statusCode).toBe(401);

    await ctx().jobs.drain();
    const done = await status(user, request.id!);
    expect(done.status).toBe('ready');
    expect(done.address).toMatchObject({ kind: 'film' });
    const rows = await sql<{ title: string }>(
      `SELECT m.title FROM media m JOIN external_ids e ON e.media_id = m.id
       WHERE e.namespace = 'tmdb:movie' AND e.external_id = $1`,
      [`${w}-1`],
    );
    expect(rows.map((row) => row.title)).toEqual([`${w} Epsilon`]);
  });

  it('answers at once when the work is already in the catalog, and queues nothing', async () => {
    const w = word();
    const user = await signup(ctx().app);
    fake.hits = [hit(`${w} Zeta`, `${w}-1`)];
    await askOk(user, `${w}-1`);
    await ctx().jobs.drain();
    const before = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM catalog_requests`);
    const again = await askOk(await signup(ctx().app), `${w}-1`, 200);
    expect(again).toMatchObject({ id: null, status: 'ready' });
    expect(again.address).toMatchObject({ kind: 'film' });
    expect(ctx().jobs.pending.filter((job) => job.name === 'catalog.import')).toHaveLength(0);
    const after = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM catalog_requests`);
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('queues one job however many people ask, and tells each of them', async () => {
    const w = word();
    const [a, b, c] = await Promise.all([signup(ctx().app), signup(ctx().app), signup(ctx().app)]);
    fake.hits = [hit(`${w} Eta`, `${w}-1`)];
    fake.fetches = [];
    const requests = await Promise.all([
      askOk(a!, `${w}-1`),
      askOk(b!, `${w}-1`),
      askOk(c!, `${w}-1`),
    ]);
    expect(new Set(requests.map((request) => request.id)).size).toBe(3);
    expect(ctx().jobs.pending.filter((job) => job.name === 'catalog.import')).toHaveLength(1);
    // Asking again is the same request.
    expect((await askOk(a!, `${w}-1`)).id).toBe(requests[0]!.id);
    await ctx().jobs.drain();
    expect(fake.fetches).toEqual([`${w}-1`]);
    for (const [index, user] of [a!, b!, c!].entries()) {
      expect((await status(user, requests[index]!.id!)).status).toBe('ready');
    }
  });

  it('fails a request for a work the provider does not have', async () => {
    const w = word();
    const user = await signup(ctx().app);
    fake.missing.add(`${w}-1`);
    const request = await askOk(user, `${w}-1`);
    await ctx().jobs.drain();
    expect(await status(user, request.id!)).toMatchObject({
      status: 'failed',
      reason: 'not_found',
    });
    // It may be asked for again later.
    fake.missing.delete(`${w}-1`);
    const retry = await askOk(user, `${w}-1`);
    expect(retry.id).not.toBe(request.id);
  });

  it('stays queued while the provider is down, and fails after a day', async () => {
    const w = word();
    const user = await signup(ctx().app);
    fake.flaky.add(`${w}-1`);
    const request = await askOk(user, `${w}-1`);
    await expect(ctx().jobs.drain()).rejects.toThrow();
    expect((await status(user, request.id!)).status).toBe('queued');
    await sql(
      `UPDATE catalog_requests SET created_at = now() - interval '25 hours' WHERE id = $1`,
      [request.id],
    );
    await ctx().app.services.catalogImport.refreshStale();
    expect(await status(user, request.id!)).toMatchObject({ status: 'failed', reason: 'timeout' });
    fake.flaky.delete(`${w}-1`);
  });

  it('refuses providers and kinds that are not enabled, and nonsense', async () => {
    const user = await signup(ctx().app);
    for (const body of [
      { provider: 'anilist', kind: 'series', externalId: '1' },
      { provider: 'tmdb', kind: 'album', externalId: '1' },
      { provider: 'musicbrainz', kind: 'album', externalId: '1' },
    ]) {
      const res = await ask(user, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error.code).toBe('provider_disabled');
    }
    for (const body of [
      {},
      { provider: 'nope', kind: 'film', externalId: '1' },
      { provider: 'tmdb', kind: 'track', externalId: '1' },
      { provider: 'tmdb', kind: 'film', externalId: '../etc' },
      { provider: 'tmdb', kind: 'film', externalId: '' },
    ]) {
      expect((await ask(user, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it('needs an account that is not suspended', async () => {
    const w = word();
    expect((await ask(null, { provider: 'tmdb', kind: 'film', externalId: w })).statusCode).toBe(
      401,
    );
    const user = await signup(ctx().app);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [user.id],
    );
    expect((await ask(user, { provider: 'tmdb', kind: 'film', externalId: w })).statusCode).toBe(
      403,
    );
    // Looking is still allowed.
    expect((await lookup(user, w)).statusCode).toBe(200);
  });

  it('limits what one person may ask for in an hour, and nobody else is held back', async () => {
    const user = await signup(ctx().app);
    const other = await signup(ctx().app);
    const w = word();
    for (let index = 0; index < CATALOG_REQUESTS_PER_HOUR; index++) {
      await askOk(user, `${w}-${index}`);
    }
    const refused = await ask(user, { provider: 'tmdb', kind: 'film', externalId: `${w}-over` });
    expect(refused.statusCode).toBe(429);
    expect(refused.json().error.code).toBe('catalog_request_limit');
    expect((await askOk(other, `${w}-other`)).status).toBe('queued');

    await sql(
      `UPDATE catalog_requests SET created_at = now() - interval '2 hours' WHERE user_id = $1`,
      [user.id],
    );
    expect((await askOk(user, `${w}-again`)).status).toBe('queued');
  });

  it('is firm about the allowance when asked in parallel', async () => {
    const user = await signup(ctx().app);
    const w = word();
    const results = await Promise.all(
      Array.from({ length: CATALOG_REQUESTS_PER_HOUR + 8 }, (_, index) =>
        ask(user, { provider: 'tmdb', kind: 'film', externalId: `${w}-p${index}` }),
      ),
    );
    expect(results.filter((res) => res.statusCode === 202)).toHaveLength(CATALOG_REQUESTS_PER_HOUR);
    expect(results.filter((res) => res.statusCode === 429)).toHaveLength(8);
  });

  it('says it is busy when too many works are waiting, but still follows ones already waiting', async () => {
    const holder = await signup(ctx().app);
    const user = await signup(ctx().app);
    const w = word();
    await sql(
      `INSERT INTO catalog_requests (user_id, provider, kind, external_id)
       SELECT $1, 'tmdb', 'film', $2::text || g FROM generate_series(1, 500) g`,
      [holder.id, w],
    );
    const busy = await ask(user, { provider: 'tmdb', kind: 'film', externalId: `${w}-new` });
    expect(busy.statusCode).toBe(503);
    expect(busy.json().error.code).toBe('catalog_busy');
    // Joining one that is already waiting adds no work.
    const joined = await ask(user, { provider: 'tmdb', kind: 'film', externalId: `${w}1` });
    expect(joined.statusCode).toBe(202);
  });
});
