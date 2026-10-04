import type { Stats } from '@rewatch/contracts';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '../src/db/client';
import { statisticsRepository as repo } from '../src/modules/statistics/repository';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

/**
 * Statistics must not cost more as a person's history grows. A heavy person (4 000
 * films, 150 series with 3 600 episodes, 150 albums, 12 000 diary entries) has tens of
 * thousands of stored rows; reading the page is a few range scans of them, and a new
 * log costs what it costs for a person with nothing, because it computes the
 * difference for the one work it touches. Rebuilding everything is the only
 * history-sized work, and it happens once, off the request path.
 */
// Volume tests make hundreds of requests; the default 5 s is for ordinary tests.
vi.setConfig({ testTimeout: 120_000 });

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);
const statistics = () => ctx().app.services.statistics;
/** Time budgets are for a developer's machine; a shared CI runner sets PERF_SLACK to allow for being slower. */
const SLACK = Number(process.env.PERF_SLACK ?? 1);
const show = (message: string) => {
  if (process.env.SHOW_PLANS) console.log(message);
};

const FILMS = 4_000;
const SERIES = 150;
const ALBUMS = 150;
const ENTRIES = 12_000;

let heavy: SignedUpUser;
let light: SignedUpUser;
let spare: string[] = [];

beforeAll(async () => {
  [heavy, light] = [await signup(ctx().app), await signup(ctx().app)];
  await sql(
    `INSERT INTO people (kind, name, slug)
     SELECT 'person', 'Perf Person ' || g, 'perf-person-' || g FROM generate_series(1, 3000) g`,
  );
  await sql(
    `INSERT INTO media (kind, slug, title, release_year, release_date, runtime_minutes)
     SELECT 'film', 'perf-film-' || g, 'Perf Film ' || g, 1950 + g % 76,
       make_date(1950 + g % 76, 6, 1), 80 + g % 100
     FROM generate_series(1, $1::int) g`,
    [FILMS + 400],
  );
  await sql(
    `CREATE TABLE perf_films AS
     SELECT m.id, substr(m.slug, 11)::int AS n FROM media m WHERE m.slug LIKE 'perf-film-%'`,
  );
  await sql(
    `CREATE TABLE perf_genres AS
     SELECT row_number() OVER (ORDER BY id) - 1 AS i, id FROM genres WHERE type = 'genre'`,
  );
  await sql(
    `INSERT INTO media_genres (media_id, genre_id, source)
     SELECT f.id, g.id, 'perf' FROM perf_films f
     JOIN LATERAL unnest(ARRAY[f.n % 37, (f.n + 7) % 37, (f.n + 13) % 37]) AS k(i) ON true
     JOIN perf_genres g ON g.i = k.i`,
  );
  await sql(
    `CREATE TABLE perf_people AS
     SELECT p.id, substr(p.slug, 13)::int AS n FROM people p WHERE p.slug LIKE 'perf-person-%'`,
  );
  await sql(
    `INSERT INTO media_credits (media_id, person_id, role, position, source)
     SELECT f.id, p.id, 'director', 0, 'perf' FROM perf_films f
     JOIN perf_people p ON p.n = 1 + f.n % 600`,
  );
  await sql(
    `INSERT INTO media_credits (media_id, person_id, role, position, source)
     SELECT f.id, p.id, 'cast', k.i, 'perf' FROM perf_films f
     CROSS JOIN generate_series(0, 7) AS k(i)
     JOIN perf_people p ON p.n = 601 + (f.n * 7 + k.i * 131) % 2400`,
  );

  // Series: two seasons of twelve episodes; albums: ten tracks.
  await sql(
    `INSERT INTO media (kind, slug, title, release_year, runtime_minutes)
     SELECT 'series', 'perf-series-' || g, 'Perf Series ' || g, 1990 + g % 35, 40
     FROM generate_series(1, $1::int) g`,
    [SERIES + 40],
  );
  await sql(
    `INSERT INTO media (kind, parent_id, position, title)
     SELECT 'season', s.id, k.i, 'Season ' || k.i
     FROM media s CROSS JOIN generate_series(1, 2) AS k(i) WHERE s.slug LIKE 'perf-series-%'`,
  );
  await sql(
    `INSERT INTO media (kind, parent_id, position, title, runtime_minutes)
     SELECT 'episode', s.id, k.i, 'Episode ' || k.i, 30 + k.i
     FROM media s CROSS JOIN generate_series(1, 12) AS k(i) WHERE s.kind = 'season'
       AND s.parent_id IN (SELECT id FROM media WHERE slug LIKE 'perf-series-%')`,
  );
  await sql(
    `INSERT INTO media (kind, slug, title, release_year, duration_ms)
     SELECT 'album', 'perf-album-' || g, 'Perf Album ' || g, 1960 + g % 60, (30 + g % 40) * 60000
     FROM generate_series(1, $1::int) g`,
    [ALBUMS],
  );
  await sql(
    `INSERT INTO media (kind, slug, parent_id, position, title, duration_ms)
     SELECT 'track', a.slug || '-t' || k.i, a.id, k.i, 'Track ' || k.i, 200000
     FROM media a CROSS JOIN generate_series(1, 10) AS k(i) WHERE a.slug LIKE 'perf-album-%'`,
  );

  // The heavy person has watched most of it, rated most, logged a lot of it.
  await sql(
    `INSERT INTO user_media (user_id, media_id, status, rating, liked, completion_count,
       status_changed_at, rated_at)
     SELECT $1::uuid, f.id, 'completed', CASE WHEN f.n % 5 = 0 THEN NULL ELSE 10 * (1 + f.n % 10) END,
       f.n % 7 = 0, 1, now() - (f.n % 2900) * interval '1 day',
       CASE WHEN f.n % 5 = 0 THEN NULL ELSE now() - (f.n % 2900) * interval '1 day' END
     FROM perf_films f WHERE f.n <= $2::int`,
    [heavy.id, FILMS],
  );
  await sql(
    `INSERT INTO user_media (user_id, media_id, status, completion_count, status_changed_at, progress_count)
     SELECT $1::uuid, m.id, 'completed', 1, now() - (random() * 2000) * interval '1 day', 0
     FROM media m
     WHERE m.kind IN ('series', 'season', 'episode', 'album', 'track')
       AND (m.slug LIKE 'perf-%' OR m.parent_id IN (SELECT id FROM media WHERE slug LIKE 'perf-%')
            OR m.parent_id IN (SELECT id FROM media WHERE parent_id IN
                 (SELECT id FROM media WHERE slug LIKE 'perf-%')))
       AND (m.slug IS NULL OR m.slug NOT IN (SELECT 'perf-series-' || g FROM generate_series(${SERIES + 1}, ${SERIES + 40}) g))`,
    [heavy.id],
  );
  await sql(
    `INSERT INTO diary_entries (user_id, media_id, consumed_on, is_repeat)
     SELECT $1::uuid, f.id, current_date - ((f.n * 37 + k.i * 211) % 2900)::int, k.i > 0
     FROM perf_films f CROSS JOIN generate_series(0, 2) AS k(i)
     WHERE f.n <= $2::int AND (f.n + k.i) % 4 = 0 LIMIT $3::int`,
    [heavy.id, FILMS, ENTRIES],
  );
  await sql(
    `INSERT INTO backlog_items (user_id, media_id, position)
     SELECT $1::uuid, f.id, 'a' || f.n FROM perf_films f WHERE f.n > $2::int`,
    [heavy.id, FILMS],
  );
  // Plans are only meaningful against current statistics, and raw seeding does not wait for autovacuum.
  await sql('ANALYZE');
  // As accounts looked before Phase 12: rows written outside the tracker, no baseline.
  await sql('UPDATE user_stats SET stats_checked_at = NULL WHERE user_id = $1', [heavy.id]);
  spare = (
    await sql<{ id: string }>(`SELECT id FROM perf_films WHERE n > $1::int ORDER BY n LIMIT 400`, [
      FILMS,
    ])
  ).map((row) => row.id);
}, 300_000);

type PlanNode = {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  Plans?: PlanNode[];
};
const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];
const dialect = new PgDialect();

/** Runs a repository read under EXPLAIN ANALYZE (the last statement it issues) and returns its plan. */
async function explain(run: (db: DbExecutor) => Promise<unknown>) {
  let plan: { 'Execution Time': number; Plan: PlanNode } | undefined;
  const client = await ctx().database.pool.connect();
  try {
    await client.query('BEGIN');
    // These tables hold a few hundred rows here, which a planner may rightly read whole; what is
    // asserted is that each read has a key range to use, so scanning is ruled out.
    await client.query('SET LOCAL enable_seqscan = off');
    const capture = {
      execute: async (query: SQL) => {
        const { sql: text, params } = dialect.sqlToQuery(query);
        const result = await client.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${text}`, params);
        plan = result.rows[0]['QUERY PLAN'][0];
        return { rows: [], rowCount: 0 };
      },
    } as unknown as DbExecutor;
    await run(capture);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  return plan!;
}

/** Every statement a call issues, each under EXPLAIN ANALYZE. */
async function explainAll(run: (db: DbExecutor) => Promise<unknown>) {
  const plans: Array<{ 'Execution Time': number; Plan: PlanNode }> = [];
  const client = await ctx().database.pool.connect();
  try {
    await client.query('BEGIN');
    const capture = {
      execute: async (query: SQL) => {
        const { sql: text, params } = dialect.sqlToQuery(query);
        const result = await client.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${text}`, params);
        plans.push(result.rows[0]['QUERY PLAN'][0]);
        return { rows: [], rowCount: 0 };
      },
    } as unknown as DbExecutor;
    await run(capture);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  return plans;
}

const reads = (plan: { Plan: PlanNode }, relation: string) =>
  flatten(plan.Plan).filter((node) => node['Relation Name'] === relation);

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function timed<T>(run: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const started = performance.now();
  const value = await run();
  return { ms: performance.now() - started, value };
}

describe('a heavy history', () => {
  it('is rebuilt from scratch once, in seconds, and then the rows are exact', async () => {
    const { ms, value } = await timed(() => statistics().recompute(heavy.id));
    const [rows] = await sql<{ features: number; periods: number }>(
      `SELECT (SELECT count(*) FROM user_feature_stats WHERE user_id = $1)::int AS features,
              (SELECT count(*) FROM user_period_stats WHERE user_id = $1)::int AS periods`,
      [heavy.id],
    );
    show(
      `full rebuild: ${ms.toFixed(0)} ms for ${rows!.features} figures + ${rows!.periods} months`,
    );
    expect(value.hadBaseline).toBe(false);
    expect(rows!.features).toBeGreaterThan(15_000);
    expect(ms).toBeLessThan(15_000 * SLACK);
    expect(await statistics().verify(heavy.id)).toBe(0);
    const again = await timed(() => statistics().recompute(heavy.id));
    show(`full rebuild, nothing changed: ${again.ms.toFixed(0)} ms`);
    expect(again.value.wrong).toBe(0);
  });

  it('reads the page from a few range scans, in milliseconds', async () => {
    await sql('ANALYZE'); // the rebuild above just filled the statistics tables
    const queries = [
      '',
      '?period=2024',
      '?kind=film&rank=rating',
      '?period=2022&kind=series&limit=25',
    ];
    for (const query of queries) {
      const times: number[] = [];
      let page: Stats | undefined;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const res = await timed(() => as(null).get(`/v1/users/${heavy.username}/stats${query}`));
        expect(res.value.statusCode, res.value.body).toBe(200);
        page = res.value.json<Stats>();
        times.push(res.ms);
      }
      show(`GET stats${query || ' (all)'}: median ${median(times).toFixed(1)} ms`);
      expect(median(times)).toBeLessThan(150 * SLACK);
      if (query === '') {
        expect(page!.overview.works).toBeGreaterThan(4_000);
        expect(page!.top.directors).toHaveLength(10);
        expect(page!.top.genres.length).toBeGreaterThan(0);
        expect(page!.years.length).toBeGreaterThan(5);
      }
    }
  });

  it('serves every read from the person’s own key range, never scanning the table', async () => {
    const reading: Array<[string, (db: DbExecutor) => Promise<unknown>, string]> = [
      [
        'top lists (all categories)',
        (db) =>
          repo.top(db, heavy.id, 'all', {
            types: ['genre', 'format', 'director', 'creator', 'actor', 'artist'],
            category: undefined,
            order: 'count',
            minRated: 3,
            limit: 10,
          }),
        'user_feature_stats',
      ],
      [
        'top lists by rating, one kind',
        (db) =>
          repo.top(db, heavy.id, '2023', {
            types: ['director', 'actor'],
            category: 'film',
            order: 'rating',
            minRated: 3,
            limit: 10,
          }),
        'user_feature_stats',
      ],
      ['totals', (db) => repo.totals(db, heavy.id, 'all'), 'user_feature_stats'],
      ['histogram', (db) => repo.histogram(db, heavy.id, 'all', undefined), 'user_feature_stats'],
      ['years', (db) => repo.years(db, heavy.id), 'user_feature_stats'],
      ['months', (db) => repo.months(db, heavy.id, '2023'), 'user_period_stats'],
    ];
    for (const [name, run, relation] of reading) {
      const plan = await explain(run);
      const nodes = reads(plan, relation);
      show(
        `${name}: ${plan['Execution Time'].toFixed(1)} ms — ${nodes
          .map((node) => `${node['Node Type']} ${node['Index Name'] ?? ''}`)
          .join(', ')}`,
      );
      expect(nodes.length, name).toBeGreaterThan(0);
      for (const node of nodes) {
        expect(node['Node Type'], `${name} scans ${relation}`).not.toBe('Seq Scan');
      }
      expect(plan['Execution Time'], name).toBeLessThan(80 * SLACK);
    }
  });

  it('never scans the catalog to work out what a person contributes, however big it is', async () => {
    // A person's cost must follow their own history. Left to itself the planner once chose to walk
    // every work of the catalog for each of the person's viewings (14 s for this person, and tens of
    // milliseconds for a person with a dozen films); the lookups are therefore forced to start from
    // the person's rows and probe the catalog by key. (The plan-shape assertions above are the real guard;
    // the time only has to tell 0.5 s from the 14 s the walk took, so it is generous.)
    const { contributionOf } = await import('../src/modules/statistics/contribution');
    const catalogTables = ['media', 'media_genres', 'media_credits', 'people'];
    for (const [name, who] of [
      ['heavy person', heavy.id],
      ['person with one film', light.id],
    ] as const) {
      const plans = await explainAll((db) => contributionOf(db, who));
      expect(plans.length, name).toBeGreaterThanOrEqual(3);
      for (const plan of plans) {
        for (const table of catalogTables) {
          for (const node of reads(plan, table)) {
            expect(node['Node Type'], `${name}: ${table}`).not.toBe('Seq Scan');
          }
        }
      }
      const total = plans.reduce((sum, plan) => sum + plan['Execution Time'], 0);
      show(`${name}: statements of a full contribution take ${total.toFixed(1)} ms in all`);
      expect(total, name).toBeLessThan((name === 'heavy person' ? 5_000 : 50) * SLACK);
    }
  });

  it('costs a new log no more than it costs a person with nothing', async () => {
    const lightFilm = await works.film({ runtime: 100 });
    const lightTimes: number[] = [];
    const heavyTimes: number[] = [];
    for (let round = 0; round < 6; round += 1) {
      const lightRes = await timed(() =>
        as(light).post('/v1/me/diary', {
          mediaId: lightFilm,
          consumedOn: '2024-05-0' + (round + 1),
        }),
      );
      expect(lightRes.value.statusCode, lightRes.value.body).toBe(201);
      lightTimes.push(lightRes.ms);
      const heavyRes = await timed(() =>
        as(heavy).post('/v1/me/diary', {
          mediaId: spare[round]!,
          consumedOn: '2024-05-0' + (round + 1),
          rating: 80,
        }),
      );
      expect(heavyRes.value.statusCode, heavyRes.value.body).toBe(201);
      heavyTimes.push(heavyRes.ms);
    }
    const [lightMedian, heavyMedian] = [median(lightTimes), median(heavyTimes)];
    show(`log: light ${lightMedian.toFixed(1)} ms, heavy ${heavyMedian.toFixed(1)} ms`);
    // Same order of cost whatever the history (a log has a dozen statements of its own).
    expect(heavyMedian).toBeLessThan(Math.max(lightMedian * 3, 150 * SLACK));
    expect(await statistics().verify(heavy.id)).toBe(0);
    expect(await statistics().verify(light.id)).toBe(0);
  });

  it('keeps ratings, status changes and un-watching just as cheap, and exact', async () => {
    const times: number[] = [];
    for (const [index, id] of spare.slice(10, 30).entries()) {
      const steps = [
        () => as(heavy).put(`/v1/me/media/${id}`, { status: 'completed' }),
        () => as(heavy).put(`/v1/me/media/${id}`, { rating: 10 + (index % 10) * 10 }),
        () => as(heavy).put(`/v1/me/media/${id}`, { liked: true }),
        () => as(heavy).put(`/v1/me/media/${id}`, { status: null, rating: null }),
      ];
      for (const step of steps) {
        const res = await timed(step);
        expect(res.value.statusCode, res.value.body).toBe(200);
        times.push(res.ms);
      }
    }
    show(
      `tracking writes: median ${median(times).toFixed(1)} ms, max ${Math.max(...times).toFixed(0)} ms`,
    );
    expect(median(times)).toBeLessThan(100 * SLACK);
    expect(await statistics().verify(heavy.id)).toBe(0);
  });

  it('marks a long series watched in one request and takes it back', async () => {
    const long = await works.series([12, 12, 12, 12, 12], { episodeRuntime: 45, runtime: 40 });
    const complete = await timed(() =>
      as(heavy).put(`/v1/me/media/${long.series}`, { status: 'completed' }),
    );
    expect(complete.value.statusCode, complete.value.body).toBe(200);
    show(`complete a 60-episode series: ${complete.ms.toFixed(0)} ms`);
    expect(complete.ms).toBeLessThan(3_000 * SLACK);
    expect(await statistics().verify(heavy.id)).toBe(0);
    const clear = await timed(() => as(heavy).put(`/v1/me/media/${long.series}`, { status: null }));
    expect(clear.value.statusCode, clear.value.body).toBe(200);
    show(`clear it: ${clear.ms.toFixed(0)} ms`);
    expect(clear.ms).toBeLessThan(3_000 * SLACK);
    expect(await statistics().verify(heavy.id)).toBe(0);
  });
});

describe('many people', () => {
  it('are rebuilt by the nightly job at a steady rate', async () => {
    const PEOPLE = 600;
    await sql(
      `INSERT INTO users (username, email)
       SELECT 'sp' || substr(md5(g::text), 1, 10), 'sp' || substr(md5(g::text), 1, 10) || '@example.test'
       FROM generate_series(1, $1::int) g`,
      [PEOPLE],
    );
    await sql(
      `CREATE TABLE crowd AS
       SELECT id, row_number() OVER (ORDER BY id) AS rn FROM users WHERE username LIKE 'sp%' AND length(username) = 12`,
    );
    await sql(
      `INSERT INTO user_media (user_id, media_id, status, rating, status_changed_at, rated_at)
       SELECT c.id, f.id, 'completed', 10 * (1 + (c.rn + k.i) % 10), now() - (k.i * 40) * interval '1 day', now()
       FROM crowd c CROSS JOIN generate_series(1, 12) AS k(i)
       JOIN perf_films f ON f.n = 1 + ((c.rn * 13 + k.i * 101) % ${FILMS})`,
    );
    await sql(
      `INSERT INTO diary_entries (user_id, media_id, consumed_on)
       SELECT c.id, f.id, current_date - (k.i * 30)::int
       FROM crowd c CROSS JOIN generate_series(1, 5) AS k(i)
       JOIN perf_films f ON f.n = 1 + ((c.rn * 29 + k.i * 7) % ${FILMS})`,
    );
    await sql(
      `UPDATE user_stats SET stats_checked_at = NULL WHERE user_id IN (SELECT id FROM crowd)`,
    );

    const { ms, value } = await timed(() => statistics().reconcile({ limit: PEOPLE }));
    show(
      `reconcile: ${value.built} people in ${ms.toFixed(0)} ms (${(ms / value.built).toFixed(1)} ms each)`,
    );
    expect(value.built).toBe(PEOPLE);
    // About 15 ms of this is the work; the rest is Docker Desktop on Windows, where the second large
    // message on a TCP connection waits ~42 ms for a delayed ACK (each first-time rebuild sends a few
    // kilobytes of rows). The bound still catches a cost that follows the size of the catalog.
    expect(ms / PEOPLE).toBeLessThan(150 * SLACK);

    // A second pass finds nothing wrong anywhere.
    const second = await timed(() => statistics().reconcile({ limit: PEOPLE }));
    show(`reconcile again: ${second.value.checked} checked in ${second.ms.toFixed(0)} ms`);
    expect(second.value.drifted).toBe(0);
    const [sample] = await sql<{ id: string }>('SELECT id FROM crowd WHERE rn = 377');
    expect(await statistics().verify(sample!.id)).toBe(0);
  }, 300_000);
});
