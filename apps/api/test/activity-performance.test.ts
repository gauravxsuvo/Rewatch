import type { Activity, Page } from '@rewatch/contracts';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/db/client';
import { activityRepository, type ActivityScope } from '../src/modules/activity/repository';
import { useTestApp } from './support/app';
import { activityFor } from './support/activity';
import { signup, type SignedUpUser } from './support/auth';
import { sqlFor } from './support/client';
import { worksFor } from './support/works';

/**
 * The feed's cost must follow the number of people followed, not the amount of
 * activity there is: seeded with 40 000 activities, a viewer following 300 people
 * must be served by index probes, one per person, each reading one page's worth.
 */
const ctx = useTestApp();
const sql = sqlFor(ctx);
const works = worksFor(ctx);
const act = activityFor(ctx);

const FOLLOWED = 300;
const OTHERS = 700;
const FILMS = 40;
const PAGE = 20;

type PlanNode = {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  'Rows Removed by Filter'?: number;
  Plans?: PlanNode[];
};

const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];

let viewer: SignedUpUser;
const followed: string[] = [];

beforeAll(async () => {
  viewer = await signup(ctx().app);
  const films = await Promise.all(Array.from({ length: FILMS }, () => works.film()));
  const tag = `perf${process.pid}`;
  await sql(
    `INSERT INTO users (username, email)
     SELECT $1 || '_' || g, $1 || '_' || g || '@example.test' FROM generate_series(1, $2::int) g`,
    [tag, FOLLOWED + OTHERS],
  );
  await sql(
    `INSERT INTO user_media (user_id, media_id, rating, rated_at)
     SELECT u.id, m.id, 80, now() FROM users u CROSS JOIN unnest($2::uuid[]) AS m(id)
     WHERE u.username LIKE $1 || '\\_%'`,
    [tag, films],
  );
  // `random()` in the select list is evaluated per row (in a lateral subquery it would be evaluated once).
  await sql(
    `INSERT INTO activities (actor_id, verb, entity_id, media_id, dedupe_key, created_at, bumped_at)
     SELECT x.user_id, 'rated', x.media_id, x.media_id, 'rated:' || x.user_id || ':' || x.media_id, x.at, x.at
     FROM (
       SELECT um.user_id, um.media_id, now() - random() * interval '60 days' AS at
       FROM user_media um
       JOIN users u ON u.id = um.user_id AND u.username LIKE $1 || '\\_%'
     ) x`,
    [tag],
  );
  const rows = await sql<{ id: string }>(
    `INSERT INTO follows (follower_id, followee_id, status)
     SELECT $2, id, 'accepted' FROM users WHERE username LIKE $1 || '\\_%'
     ORDER BY username LIMIT $3 RETURNING followee_id AS id`,
    [tag, viewer.id, FOLLOWED],
  );
  followed.push(...rows.map((row) => row.id));
  await sql(`ANALYZE activities`);
  await sql(`ANALYZE follows`);
  await sql(`ANALYZE user_media`);
  await sql(`ANALYZE users`);
}, 120_000);

const dialect = new PgDialect();

/** Runs the repository's page query under EXPLAIN ANALYZE. */
async function explain(scope: ActivityScope, options: { cursor?: boolean; type?: boolean } = {}) {
  let plan: { 'Execution Time': number; Plan: PlanNode } | undefined;
  const capture = {
    execute: async (query: SQL) => {
      const { sql: text, params } = dialect.sqlToQuery(query);
      const result = await ctx().database.pool.query(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${text}`,
        params,
      );
      plan = result.rows[0]['QUERY PLAN'][0];
      return { rows: [] };
    },
  } as unknown as DbExecutor;
  await activityRepository.page(capture, {
    viewerId: viewer.id,
    scope,
    verbs: options.type ? ['rated'] : undefined,
    after: options.cursor
      ? { at: new Date(Date.now() - 30 * 86_400_000).toISOString(), id: viewer.id }
      : null,
    limit: PAGE,
  });
  return plan!;
}

describe('the feed at volume', () => {
  it('has the volume it claims', async () => {
    const [row] = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM activities`);
    expect(row!.n).toBeGreaterThanOrEqual((FOLLOWED + OTHERS) * FILMS);
    expect(followed).toHaveLength(FOLLOWED);
  });

  for (const [name, options] of [
    ['the first page', {}],
    ['a later page', { cursor: true }],
    ['a filtered page', { type: true }],
  ] as const) {
    it(`reads ${name} through the per-person index, not the whole table`, async () => {
      const plan = await explain({ feedOf: viewer.id }, options);
      const nodes = flatten(plan.Plan);
      const probes = nodes.filter((node) => node['Index Name'] === 'activities_actor_idx');
      expect(probes.length, 'uses activities_actor_idx').toBeGreaterThan(0);
      expect(
        nodes.some(
          (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'activities',
        ),
        'never scans the whole activities table',
      ).toBe(false);
      const read = probes.reduce(
        (sum, node) =>
          sum +
          (node['Actual Rows'] + (node['Rows Removed by Filter'] ?? 0)) * node['Actual Loops'],
        0,
      );
      // At most one page (plus one) per person followed, of 40 000 activities in all.
      expect(read).toBeGreaterThan(0);
      expect(read).toBeLessThanOrEqual(FOLLOWED * (PAGE + 1));
      expect(plan['Execution Time']).toBeLessThan(750);
    });
  }

  it('reads one person’s activity page through the same index', async () => {
    const plan = await explain({ user: followed[0]! });
    const nodes = flatten(plan.Plan);
    expect(nodes.some((node) => node['Index Name'] === 'activities_actor_idx')).toBe(true);
    expect(
      nodes.some(
        (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'activities',
      ),
    ).toBe(false);
  });

  it('serves the newest activity of everyone followed, and nothing else', async () => {
    const started = Date.now();
    const res = await act.as(viewer).get(`/v1/feed?limit=${PAGE}`);
    const elapsed = Date.now() - started;
    expect(res.statusCode).toBe(200);
    const page = res.json<Page<Activity>>();
    expect(page.items).toHaveLength(PAGE);
    expect(page.nextCursor).toBeTruthy();

    const expected = await sql<{ id: string }>(
      `SELECT a.id FROM activities a
       JOIN follows f ON f.followee_id = a.actor_id AND f.follower_id = $1 AND f.status = 'accepted'
       ORDER BY a.bumped_at DESC, a.id DESC LIMIT $2`,
      [viewer.id, PAGE],
    );
    expect(page.items.map((item) => item.id)).toEqual(expected.map((row) => row.id));
    expect(elapsed).toBeLessThan(2_000);
  });

  it('pages through to the end without repeats', async () => {
    const pages = await act.allPages(viewer, 100);
    const ids = pages.flat().map((item) => item.id);
    expect(ids).toHaveLength(FOLLOWED * FILMS);
    expect(new Set(ids).size).toBe(ids.length);
  }, 120_000);
});
