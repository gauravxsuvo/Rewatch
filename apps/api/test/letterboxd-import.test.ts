import { IMPORTS_PER_DAY, type ImportItem, type ImportState } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import type { ProviderRegistry } from '../src/modules/catalog-import/registry';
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
import { worksFor } from './support/works';

/** The wider catalog, as the test controls it: what it holds, and whether it is up. */
class FakeProvider implements MediaProvider {
  readonly id = 'tmdb' as const;
  readonly kinds = ['film', 'series'] as const;
  hits: ProviderHit[] = [];
  fetches: string[] = [];
  searches: Array<{ query: string; year?: number }> = [];
  down = false;

  async search(
    kind: 'film' | 'series' | 'album',
    query: string,
    limit: number,
    options: { year?: number } = {},
  ) {
    this.searches.push({ query, year: options.year });
    if (this.down) throw new ProviderError('tmdb', 'unavailable', 'down');
    const words = fold(query).split(/\s+/);
    return this.hits
      .filter(
        (hit) =>
          hit.kind === kind &&
          (options.year === undefined || hit.year === options.year) &&
          words.every((word) => fold(hit.title).includes(word)),
      )
      .slice(0, limit);
  }

  async fetchMedia(
    kind: 'film' | 'series' | 'album',
    externalId: string,
  ): Promise<NormalizedMedia> {
    this.fetches.push(externalId);
    const hit = this.hits.find((candidate) => candidate.externalId === externalId);
    return {
      kind,
      externalIds: [{ namespace: 'tmdb:movie', id: externalId }],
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

const ctx = useTestApp({ providers });
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

let counter = 0;
const word = () => `lbx${++counter}q${process.pid % 1000}`;

const hit = (title: string, externalId: string, year: number): ProviderHit => ({
  kind: 'film',
  externalId,
  title,
  year,
  posterUrl: null,
  byline: null,
  overview: null,
});

const start = (user: SignedUpUser | null, items: Array<Partial<ImportItem> & { name: string }>) =>
  as(user).post('/v1/me/imports', {
    source: 'letterboxd',
    items: items.map((item) => ({ year: null, ...item })),
  });

/** Starts an import, lets the worker finish it, and returns where it ended. */
async function importAll(
  user: SignedUpUser,
  items: Array<Partial<ImportItem> & { name: string }>,
): Promise<ImportState> {
  const started = await start(user, items);
  expect(started.statusCode, started.body).toBe(202);
  await ctx().jobs.drain();
  const state = await as(user).get('/v1/me/imports/latest');
  expect(state.statusCode, state.body).toBe(200);
  return state.json<ImportState>();
}

describe('importing a Letterboxd history', () => {
  it('needs an account and a sensible request', async () => {
    const user = await signup(ctx().app);
    const film = { name: 'Heat', year: 1995 };
    expect((await start(null, [film])).statusCode).toBe(401);
    expect((await as(null).get('/v1/me/imports/latest')).statusCode).toBe(401);
    expect((await start(user, [])).statusCode).toBe(400);
    expect((await start(user, [{ name: '', year: 1995 }])).statusCode).toBe(400);
    expect((await start(user, [{ ...film, rating: 55 }])).statusCode).toBe(400);
    expect((await start(user, [{ ...film, entries: [{ date: '31-12-1999' }] }])).statusCode).toBe(
      400,
    );
    const wrongSource = await as(user).post('/v1/me/imports', { source: 'trakt', items: [film] });
    expect(wrongSource.statusCode).toBe(400);
  });

  it('says nothing has been imported before the first one', async () => {
    const user = await signup(ctx().app);
    const state = (await as(user).get('/v1/me/imports/latest')).json<ImportState>();
    expect(state).toEqual({ import: null, unmatched: [] });
  });

  it('matches films already in the catalog by title and year, and applies the history', async () => {
    const user = await signup(ctx().app);
    const [amelie, spider, heat] = await Promise.all([
      works.film({ title: 'Amélie', releaseYear: 2001 }),
      works.film({ title: 'Spider-Man: Into the Spider-Verse', releaseYear: 2018 }),
      works.film({ title: 'Heat', releaseYear: 1995 }),
    ]);

    const state = await importAll(user, [
      {
        name: 'Amelie',
        year: 2001,
        rating: 90,
        liked: true,
        entries: [
          { date: '2020-03-01', rating: 90 },
          { date: '2021-05-05', rewatch: true, note: 'Still lovely' },
        ],
      },
      // A year off by one is still the film; punctuation is set aside.
      { name: 'spider man into the spider verse', year: 2019, watchlist: true },
      { name: 'Heat', year: 1995, watched: true },
      { name: 'A Film Nobody Has Heard Of', year: 1999 },
    ]);

    expect(state.import).toMatchObject({
      status: 'done',
      total: 4,
      processed: 4,
      imported: 3,
      added: 0,
      notFound: 1,
      failed: 0,
    });
    expect(state.import!.finishedAt).not.toBeNull();
    expect(state.unmatched).toEqual([
      { name: 'A Film Nobody Has Heard Of', year: 1999, reason: 'not_found' },
    ]);

    const [row] = await sql<{
      status: string;
      rating: number;
      liked: boolean;
      completion_count: number;
    }>(
      `SELECT status, rating, liked, completion_count FROM user_media WHERE user_id = $1 AND media_id = $2`,
      [user.id, amelie],
    );
    expect(row).toMatchObject({ status: 'completed', rating: 90, liked: true });
    const entries = await sql<{
      consumed_on: string;
      is_repeat: boolean;
      source: string;
      note: string | null;
    }>(
      `SELECT consumed_on::text, is_repeat, source, note FROM diary_entries
       WHERE user_id = $1 AND media_id = $2 ORDER BY consumed_on`,
      [user.id, amelie],
    );
    expect(entries).toEqual([
      { consumed_on: '2020-03-01', is_repeat: false, source: 'import', note: null },
      { consumed_on: '2021-05-05', is_repeat: true, source: 'import', note: 'Still lovely' },
    ]);
    const [dates] = await sql<{ first: string; last: string; count: number }>(
      `SELECT first_completed_on::text AS first, last_completed_on::text AS last, completion_count AS count
       FROM user_media WHERE user_id = $1 AND media_id = $2`,
      [user.id, amelie],
    );
    expect(dates).toEqual({ first: '2020-03-01', last: '2021-05-05', count: 2 });

    // Watchlisted, not watched: it is in the backlog and nowhere else.
    expect(
      await sql(`SELECT 1 FROM backlog_items WHERE user_id = $1 AND media_id = $2`, [
        user.id,
        spider,
      ]),
    ).toHaveLength(1);
    expect(
      await sql(`SELECT 1 FROM user_media WHERE user_id = $1 AND media_id = $2`, [user.id, spider]),
    ).toHaveLength(0);

    // "Watched" with no dates marks it watched without inventing a diary entry.
    const [watched] = await sql<{ status: string }>(
      `SELECT status FROM user_media WHERE user_id = $1 AND media_id = $2`,
      [user.id, heat],
    );
    expect(watched?.status).toBe('completed');
    expect(
      await sql(`SELECT 1 FROM diary_entries WHERE user_id = $1 AND media_id = $2`, [
        user.id,
        heat,
      ]),
    ).toHaveLength(0);

    // A history is not news: nothing reaches anyone's feed.
    expect(await sql(`SELECT 1 FROM activities WHERE actor_id = $1`, [user.id])).toHaveLength(0);
  });

  it('does not take a different film for the one asked for', async () => {
    const user = await signup(ctx().app);
    await works.film({ title: 'Heat Wave', releaseYear: 1995 });
    const w = word();
    const state = await importAll(user, [
      { name: `${w} Heat`, year: 1995 },
      { name: 'Heat', year: 2031 },
    ]);
    expect(state.import).toMatchObject({ imported: 0, notFound: 2 });
  });

  it('adds a film the catalog does not have from the wider catalog, and applies the history to it', async () => {
    const user = await signup(ctx().app);
    const title = `Paddington ${word()}`;
    fake.hits = [hit(title, `${title}-id`, 2017), hit(`${title} Returns`, `${title}-other`, 2022)];
    fake.fetches = [];
    fake.searches = [];

    const state = await importAll(user, [
      { name: title, year: 2017, rating: 80, entries: [{ date: '2019-01-02' }] },
    ]);

    expect(state.import).toMatchObject({ status: 'done', imported: 1, added: 1, notFound: 0 });
    // The year was tried first.
    expect(fake.searches[0]).toEqual({ query: title, year: 2017 });
    expect(fake.fetches).toEqual([`${title}-id`]);
    const [added] = await sql<{ id: string }>(`SELECT id FROM media WHERE title = $1`, [title]);
    expect(added).toBeDefined();
    const [row] = await sql<{ rating: number }>(
      `SELECT rating FROM user_media WHERE user_id = $1 AND media_id = $2`,
      [user.id, added!.id],
    );
    expect(row?.rating).toBe(80);

    // The next person's import finds it in the catalog and does not ask again.
    const other = await signup(ctx().app);
    fake.fetches = [];
    fake.searches = [];
    const again = await importAll(other, [{ name: title, year: 2017, watched: true }]);
    expect(again.import).toMatchObject({ imported: 1, added: 0 });
    expect(fake.searches).toEqual([]);
    expect(fake.fetches).toEqual([]);
  });

  it('finds a film whose year the export has wrong, by searching again without it', async () => {
    const user = await signup(ctx().app);
    const title = `Offbeat ${word()}`;
    fake.hits = [hit(title, `${title}-id`, 2018)];
    fake.searches = [];
    const state = await importAll(user, [{ name: title, year: 2016 }]);
    // Two years off: the year-narrowed search finds nothing, the plain one finds it, but an
    // exact title two years off is within what is allowed.
    expect(fake.searches.map((search) => search.year)).toEqual([2016, undefined]);
    expect(state.import).toMatchObject({ imported: 1, added: 1 });
  });

  it('keeps what you already have, and a second import changes nothing', async () => {
    const user = await signup(ctx().app);
    const id = await works.film({ title: `Keeper ${word()}`, releaseYear: 2010 });
    const [{ title }] = (await sql<{ title: string }>(`SELECT title FROM media WHERE id = $1`, [
      id,
    ])) as [{ title: string }];
    await as(user).put(`/v1/me/media/${id}`, { rating: 50 });
    await as(user).post('/v1/me/diary', { mediaId: id, consumedOn: '2020-06-06' });

    const items = [
      {
        name: title,
        year: 2010,
        rating: 100,
        liked: true,
        entries: [{ date: '2020-06-06' }, { date: '2020-07-07' }],
      },
    ];
    expect((await importAll(user, items)).import).toMatchObject({ status: 'done', imported: 1 });
    const state = async () =>
      (
        await sql<{ rating: number; liked: boolean; entries: number }>(
          `SELECT um.rating, um.liked,
             (SELECT count(*)::int FROM diary_entries d WHERE d.user_id = um.user_id AND d.media_id = um.media_id) AS entries
           FROM user_media um WHERE um.user_id = $1 AND um.media_id = $2`,
          [user.id, id],
        )
      )[0];
    // The rating you gave stays; the like is added; the day already logged is not logged twice.
    expect(await state()).toEqual({ rating: 50, liked: true, entries: 2 });

    expect((await importAll(user, items)).import).toMatchObject({ status: 'done', imported: 1 });
    expect(await state()).toEqual({ rating: 50, liked: true, entries: 2 });
  });

  it('imports a review as the person’s own, without announcing it', async () => {
    const user = await signup(ctx().app);
    const title = `Reviewed ${word()}`;
    const id = await works.film({ title, releaseYear: 2012 });
    const state = await importAll(user, [
      {
        name: title,
        year: 2012,
        rating: 70,
        entries: [{ date: '2022-02-02' }],
        review: 'A fine film.\n\nSee it.',
      },
    ]);
    expect(state.import).toMatchObject({ imported: 1, failed: 0 });
    const reviews = await sql<{ body: string; rating: number; diary_entry_id: string | null }>(
      `SELECT body, rating, diary_entry_id FROM reviews WHERE user_id = $1 AND media_id = $2`,
      [user.id, id],
    );
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ body: 'A fine film.\n\nSee it.', rating: 70 });
    expect(reviews[0]!.diary_entry_id).not.toBeNull();
    const [stats] = await sql<{ review_count: number }>(
      `SELECT review_count FROM media_stats WHERE media_id = $1`,
      [id],
    );
    expect(stats?.review_count).toBe(1);
    expect(await sql(`SELECT 1 FROM activities WHERE actor_id = $1`, [user.id])).toHaveLength(0);
    // Importing again does not write the review twice.
    await importAll(user, [{ name: title, year: 2012, review: 'Different words.' }]);
    expect(
      await sql(`SELECT 1 FROM reviews WHERE user_id = $1 AND media_id = $2`, [user.id, id]),
    ).toHaveLength(1);
  });

  it('lets one import run at a time, and stops one on request', async () => {
    const user = await signup(ctx().app);
    const first = await start(user, [{ name: `Waiting ${word()}`, year: 2000 }]);
    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({ status: 'queued', total: 1, processed: 0 });
    const second = await start(user, [{ name: 'Another', year: 2001 }]);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: { code: 'import_running' } });

    const id = first.json<{ id: string }>().id;
    expect((await as(await signup(ctx().app)).post(`/v1/me/imports/${id}/cancel`)).statusCode).toBe(
      404,
    );
    const cancelled = await as(user).post(`/v1/me/imports/${id}/cancel`);
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(cancelled.json<ImportState>().import).toMatchObject({ status: 'cancelled' });
    // The queued job finds it closed and does nothing.
    await ctx().jobs.drain();
    expect((await as(user).get('/v1/me/imports/latest')).json<ImportState>().import).toMatchObject({
      status: 'cancelled',
      processed: 0,
    });
    // Now another can start.
    expect((await start(user, [{ name: 'Another', year: 2001 }])).statusCode).toBe(202);
    await ctx().jobs.drain();
  });

  it('waits out a provider outage and carries on where it stopped', async () => {
    const user = await signup(ctx().app);
    const title = `Late ${word()}`;
    fake.hits = [hit(title, `${title}-id`, 2015)];
    fake.down = true;
    const started = await start(user, [{ name: title, year: 2015, rating: 60 }]);
    const { id } = started.json<{ id: string }>();
    const { imports } = ctx().app.services;

    await expect(imports.runJob({ importId: id })).rejects.toBeInstanceOf(ProviderError);
    const during = (await as(user).get('/v1/me/imports/latest')).json<ImportState>();
    expect(during.import).toMatchObject({ status: 'running', processed: 0 });

    fake.down = false;
    await imports.runJob({ importId: id });
    const after = (await as(user).get('/v1/me/imports/latest')).json<ImportState>();
    expect(after.import).toMatchObject({ status: 'done', processed: 1, imported: 1, added: 1 });
    await ctx().jobs.drain();
  });

  it('gives up on a film after the provider has failed three times', async () => {
    const user = await signup(ctx().app);
    fake.down = true;
    const started = await start(user, [{ name: `Never ${word()}`, year: 2015 }]);
    const { id } = started.json<{ id: string }>();
    const { imports } = ctx().app.services;
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(imports.runJob({ importId: id })).rejects.toBeInstanceOf(ProviderError);
    }
    fake.down = false;
    await imports.runJob({ importId: id });
    const state = (await as(user).get('/v1/me/imports/latest')).json<ImportState>();
    expect(state.import).toMatchObject({ status: 'done', processed: 1, failed: 1, imported: 0 });
    expect(state.unmatched[0]).toMatchObject({ reason: 'unavailable' });
    await ctx().jobs.drain();
  });

  it('allows only a few imports a day', async () => {
    const user = await signup(ctx().app);
    for (let i = 0; i < IMPORTS_PER_DAY; i++) {
      await sql(
        `INSERT INTO imports (user_id, source, total, status, finished_at)
         VALUES ($1, 'letterboxd', 1, 'done', now())`,
        [user.id],
      );
    }
    const res = await start(user, [{ name: 'One too many', year: 2001 }]);
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ error: { code: 'too_many_imports' } });
  });

  it('forgets old finished imports, and closes ones that were abandoned', async () => {
    const user = await signup(ctx().app);
    const [old] = await sql<{ id: string }>(
      `INSERT INTO imports (user_id, source, total, status, finished_at, created_at)
       VALUES ($1, 'letterboxd', 1, 'done', now() - interval '100 days', now() - interval '100 days')
       RETURNING id`,
      [user.id],
    );
    await sql(
      `INSERT INTO import_items (import_id, position, name, payload) VALUES ($1, 0, 'x', '{}')`,
      [old!.id],
    );
    const [stuck] = await sql<{ id: string }>(
      `INSERT INTO imports (user_id, source, total, status, created_at)
       VALUES ($1, 'letterboxd', 1, 'running', now() - interval '5 days') RETURNING id`,
      [user.id],
    );
    const result = await ctx().app.services.imports.maintain();
    expect(result.purged).toBeGreaterThanOrEqual(1);
    expect(result.closed).toBeGreaterThanOrEqual(1);
    expect(await sql(`SELECT 1 FROM imports WHERE id = $1`, [old!.id])).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM import_items WHERE import_id = $1`, [old!.id])).toHaveLength(0);
    const [closed] = await sql<{ status: string }>(`SELECT status FROM imports WHERE id = $1`, [
      stuck!.id,
    ]);
    expect(closed?.status).toBe('failed');
  });
});
