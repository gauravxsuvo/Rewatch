import { beforeAll, describe, expect, it } from 'vitest';
import { discussionsRepository } from '../src/modules/discussions/repository';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { sqlFor } from './support/client';
import { discussionsFor } from './support/discussions';
import { explainer, flatten, scansOf, slowest, type Plan } from './support/explain';

/**
 * A work's discussions, the community page and a long thread must cost what a page costs, not
 * what the tables hold: 200 000 discussions (60 000 about one hot film), a thread of 20 000
 * replies and 3 000 people, every list served by its index and reading about one page of rows.
 */
// The nightly recount runs in the worker, whose statements may take 120 s; what the test judges is
// its own time budget below, not the API's 15 s limit on one statement (which a slow shared
// runner can pass in a single pass over every row without anything being wrong).
const ctx = useTestApp({ statementTimeoutMs: 120_000 });
const sql = sqlFor(ctx);
const d = discussionsFor(ctx);
const explain = explainer(ctx);
const slack = Number(process.env.PERF_SLACK ?? 1);

const PEOPLE = 3_000;
const HOT = 60_000;
const COLD = 140_000;
const PAGE = 20;

let hotFilm: string;
let hotThread: string;
let viewer: SignedUpUser;

const show = (name: string, plan: Plan) => {
  if (!process.env.SHOW_PLANS) return;
  const reads = flatten(plan.Plan)
    .filter((node) => node['Relation Name'] || node['Index Name'])
    .map(
      (node) =>
        `  ${node['Node Type']} ${node['Index Name'] ?? node['Relation Name']}: ${node['Actual Rows']} rows × ${node['Actual Loops']}`,
    );
  console.log([`${name}: ${plan['Execution Time'].toFixed(1)} ms`, ...reads].join('\n'));
};

const rowsRead = (plan: Plan, relation: string) =>
  flatten(plan.Plan)
    .filter((node) => node['Relation Name'] === relation && node['Index Name'])
    .reduce((sum, node) => sum + node['Actual Rows'] * node['Actual Loops'], 0);

beforeAll(async () => {
  viewer = await signup(ctx().app);
  const tag = `dperf${process.pid}`;
  await sql(
    `INSERT INTO users (username, email)
     SELECT $1 || '_' || g, $1 || '_' || g || '@example.test' FROM generate_series(1, $2::int) g`,
    [tag, PEOPLE],
  );
  // Works: one hot film, then films, series and albums; and some people.
  const [hot] = await sql<{ id: string }>(
    `INSERT INTO media (kind, slug, title, release_year) VALUES ('film', $1, 'The Hot Film', 2020) RETURNING id`,
    [`${tag}-hot`],
  );
  hotFilm = hot!.id;
  await sql(
    `INSERT INTO media (kind, slug, title, release_year)
     SELECT (ARRAY['film','film','film','series','album'])[1 + g % 5], $1 || '-m' || g, 'Work ' || g, 2000 + g % 25
     FROM generate_series(1, 500) g`,
    [tag],
  );
  await sql(
    `INSERT INTO people (kind, name, slug) SELECT 'person', 'Person ' || g, $1 || '-p' || g FROM generate_series(1, 200) g`,
    [tag],
  );
  // The hot film's discussions, in chunks (the pool's statement timeout is 15 s).
  const authors = `(SELECT array_agg(id) FROM users WHERE username LIKE '${tag}\\_%')`;
  // (`random()` is drawn in the select list of a subquery, once per row: in an uncorrelated LATERAL it would be drawn once.)
  for (let from = 0; from < HOT; from += 20_000) {
    await sql(
      `INSERT INTO discussions (author_id, media_id, title, body, vote_count, reply_count, created_at, last_activity_at)
       SELECT a.ids[1 + t.pick], $1::uuid, 'Hot thread ' || t.g, 'Body ' || t.g,
              (t.r1 * t.r2 * 200)::int, (t.r2 * 5)::int, t.at, t.at + t.r1 * interval '30 days'
       FROM (SELECT g, (random() * ($4::int - 1))::int AS pick, random() AS r1, random() AS r2,
                    now() - random() * interval '730 days' AS at
             FROM generate_series($2::int + 1, $2::int + $3::int) g) t
       CROSS JOIN (SELECT ${authors} AS ids) a`,
      [hotFilm, from, 20_000, PEOPLE],
    );
  }
  // Everything else: spread over the other works (5% about people), a few hidden or deleted.
  for (let from = 0; from < COLD; from += 20_000) {
    await sql(
      `WITH pool AS (
         SELECT (SELECT array_agg(id ORDER BY slug) FROM media WHERE slug LIKE $1 || '-m%') AS works,
                (SELECT array_agg(id ORDER BY slug) FROM people WHERE slug LIKE $1 || '-p%') AS people,
                ${authors} AS authors)
       INSERT INTO discussions (author_id, media_id, person_id, title, body, vote_count, reply_count,
                                created_at, last_activity_at, moderation_state, deleted_at)
       SELECT pool.authors[1 + t.pick],
              CASE WHEN t.about_person THEN NULL ELSE pool.works[1 + t.work] END,
              CASE WHEN t.about_person THEN pool.people[1 + t.person] END,
              'Thread ' || t.g, 'Body ' || t.g, (t.r1 * t.r2 * 100)::int, (t.r2 * 3)::int,
              t.at, t.at + t.r1 * interval '10 days',
              CASE WHEN t.g % 50 = 0 THEN 'hidden' ELSE 'visible' END,
              CASE WHEN t.g % 60 = 1 THEN now() ELSE NULL END
       FROM (SELECT g, (random() * ($4::int - 1))::int AS pick, (random() * 499)::int AS work,
                    (random() * 199)::int AS person, random() < 0.05 AS about_person,
                    random() AS r1, random() AS r2, now() - random() * interval '730 days' AS at
             FROM generate_series($2::int + 1, $2::int + $3::int) g) t
       CROSS JOIN pool`,
      [tag, from, 20_000, PEOPLE],
    );
  }
  // Three pinned on the hot film, and a thread with a very long conversation.
  await sql(
    `UPDATE discussions SET pinned_at = now(), pinned_by = $2
     WHERE id IN (SELECT id FROM discussions WHERE media_id = $1 ORDER BY vote_count DESC LIMIT 3)`,
    [hotFilm, viewer.id],
  );
  const [thread] = await sql<{ id: string }>(
    `INSERT INTO discussions (author_id, media_id, title, body) VALUES ($1, $2, 'The long one', 'Talk') RETURNING id`,
    [viewer.id, hotFilm],
  );
  hotThread = thread!.id;
  await sql(
    `INSERT INTO comments (author_id, discussion_id, body, created_at)
     SELECT a.ids[1 + (g % $2::int)], $1::uuid, 'Reply ' || g, now() - (20000 - g) * interval '1 minute'
     FROM generate_series(1, 20000) g CROSS JOIN (SELECT ${authors} AS ids) a`,
    [hotThread, PEOPLE],
  );
  await sql(`UPDATE discussions SET reply_count = 20000 WHERE id = $1`, [hotThread]);
  await sql(
    `INSERT INTO discussion_votes (discussion_id, user_id)
     SELECT $1::uuid, id FROM users WHERE username LIKE $2 || '\\_%' LIMIT 1500`,
    [hotThread, tag],
  );
  for (const table of ['discussions', 'discussion_votes', 'comments', 'users', 'media', 'people']) {
    await sql(`ANALYZE ${table}`);
  }
}, 240_000);

const page = (
  sort: 'active' | 'new' | 'top',
  after: Parameters<typeof discussionsRepository.pageForSubject>[3]['after'] = null,
) =>
  explain((db) =>
    discussionsRepository.pageForSubject(db, viewer.id, hotFilm, { sort, after, limit: PAGE }),
  );

describe('discussions at volume', () => {
  it('has the volume it claims', async () => {
    const [row] = await sql<{ total: number; hot: number }>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE media_id = $1)::int AS hot FROM discussions`,
      [hotFilm],
    );
    expect(row!.total).toBeGreaterThanOrEqual(HOT + COLD);
    expect(row!.hot).toBeGreaterThanOrEqual(HOT);
  });

  for (const [sort, index] of [
    ['active', 'discussions_subject_active_idx'],
    ['new', 'discussions_subject_new_idx'],
    ['top', 'discussions_subject_top_idx'],
  ] as const) {
    it(`serves the hot film’s first page by ${sort} from its index, reading about a page`, async () => {
      const plan = await page(sort);
      show(`the hot film by ${sort}`, plan);
      expect(scansOf(plan.Plan, 'discussions')).toEqual([]);
      expect(flatten(plan.Plan).some((node) => node['Index Name'] === index)).toBe(true);
      expect(rowsRead(plan, 'discussions'), slowest(plan)).toBeLessThan(PAGE * 4);
      expect(plan['Execution Time'], slowest(plan)).toBeLessThan(60 * slack);
    });
  }

  it('serves a page deep in the list as cheaply as the first', async () => {
    const [row] = await sql<{ at: string; id: string; votes: number }>(
      `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at, id, vote_count AS votes
       FROM discussions WHERE media_id = $1 AND deleted_at IS NULL AND moderation_state = 'visible'
       ORDER BY created_at DESC OFFSET 30000 LIMIT 1`,
      [hotFilm],
    );
    for (const sort of ['new', 'top'] as const) {
      const plan = await page(sort, { at: row!.at, id: row!.id, votes: row!.votes });
      show(`deep page by ${sort}`, plan);
      expect(scansOf(plan.Plan, 'discussions')).toEqual([]);
      expect(rowsRead(plan, 'discussions'), slowest(plan)).toBeLessThan(PAGE * 4);
      expect(plan['Execution Time'], slowest(plan)).toBeLessThan(60 * slack);
    }
  });

  it('reads the pinned ones from the pinned index', async () => {
    const plan = await explain((db) => discussionsRepository.pinned(db, viewer.id, hotFilm, 3));
    show('pinned', plan);
    expect(scansOf(plan.Plan, 'discussions')).toEqual([]);
    expect(flatten(plan.Plan).some((node) => node['Index Name'] === 'discussions_pinned_idx')).toBe(
      true,
    );
    expect(plan['Execution Time'], slowest(plan)).toBeLessThan(40 * slack);
  });

  for (const [sort, index] of [
    ['active', 'discussions_recent_idx'],
    ['new', 'discussions_created_idx'],
    ['top', 'discussions_top_idx'],
  ] as const) {
    it(`serves the community page by ${sort} from its index`, async () => {
      const plan = await explain((db) =>
        discussionsRepository.pageHub(db, viewer.id, {
          sort,
          kind: undefined,
          after: null,
          limit: PAGE,
        }),
      );
      show(`the community page by ${sort}`, plan);
      expect(scansOf(plan.Plan, 'discussions')).toEqual([]);
      expect(flatten(plan.Plan).some((node) => node['Index Name'] === index)).toBe(true);
      expect(rowsRead(plan, 'discussions'), slowest(plan)).toBeLessThan(PAGE * 6);
      expect(plan['Execution Time'], slowest(plan)).toBeLessThan(80 * slack);
    });
  }

  for (const kind of ['film', 'series', 'album', 'person'] as const) {
    it(`narrows the community page to ${kind}s without reading the table`, async () => {
      const plan = await explain((db) =>
        discussionsRepository.pageHub(db, viewer.id, {
          sort: 'active',
          kind,
          after: null,
          limit: PAGE,
        }),
      );
      show(`community page, ${kind}`, plan);
      expect(scansOf(plan.Plan, 'discussions')).toEqual([]);
      // A rare kind walks the recent index further, but nowhere near the table.
      expect(rowsRead(plan, 'discussions'), slowest(plan)).toBeLessThan(5_000);
      expect(plan['Execution Time'], slowest(plan)).toBeLessThan(200 * slack);
    });
  }

  it('pages the replies of a thread of 20 000 from the replies index', async () => {
    const plan = await explain(async (db) => {
      const { commentsRepository } = await import('../src/modules/comments/repository');
      return commentsRepository.pageOfSubject(
        db,
        viewer.id,
        { kind: 'discussion', id: hotThread },
        {
          after: null,
          limit: PAGE,
        },
      );
    });
    show('replies', plan);
    expect(scansOf(plan.Plan, 'comments')).toEqual([]);
    expect(
      flatten(plan.Plan).some((node) => node['Index Name'] === 'comments_discussion_idx'),
    ).toBe(true);
    expect(plan['Execution Time'], slowest(plan)).toBeLessThan(80 * slack);
  });

  it('votes, replies and reads on the hot thread in a few milliseconds each', async () => {
    const [voter] = await sql<{ id: string }>(
      `SELECT id FROM users WHERE id NOT IN (SELECT user_id FROM discussion_votes WHERE discussion_id = $1) LIMIT 1`,
      [hotThread],
    );
    const timed = async (run: () => Promise<unknown>) => {
      const started = performance.now();
      await run();
      return performance.now() - started;
    };
    const voted = await timed(() =>
      ctx().database.pool.query(
        `WITH v AS (INSERT INTO discussion_votes (discussion_id, user_id) VALUES ($1, $2) RETURNING 1)
         UPDATE discussions SET vote_count = vote_count + 1 WHERE id = $1`,
        [hotThread, voter!.id],
      ),
    );
    expect(voted).toBeLessThan(100 * slack);
    // Through the API: the discussion, its first replies and its list entry.
    const read = await timed(async () => {
      const res = await d.readRaw(viewer, hotThread);
      expect(res.statusCode).toBe(200);
    });
    const replies = await timed(() => d.repliesOf(viewer, hotThread, '?limit=20'));
    const list = await timed(() => d.forMedia(viewer, hotFilm, '?limit=20'));
    for (const ms of [read, replies, list]) expect(ms).toBeLessThan(400 * slack);
  });

  // Its own budget is 12 s (times the slack); the test's cutoff has to leave room for the second pass.
  it(
    'recounts everything at night in seconds, and finds nothing wrong',
    { timeout: (12 * slack + 20) * 1000 },
    async () => {
      const started = performance.now();
      const result = await ctx().app.services.discussions.maintain();
      const seconds = (performance.now() - started) / 1000;
      expect(seconds).toBeLessThan(12 * slack);
      // The seed wrote arbitrary counters: the recount fixes them, and a second one finds nothing.
      expect(result.repaired).toBeGreaterThan(0);
      expect((await ctx().app.services.discussions.maintain()).repaired).toBe(0);
    },
  );
});
