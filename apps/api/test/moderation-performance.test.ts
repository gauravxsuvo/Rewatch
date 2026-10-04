import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/db/client';
import { moderationRepository } from '../src/modules/moderation/repository';
import { useTestApp } from './support/app';
import { sqlFor } from './support/client';
import { moderationFor } from './support/moderation';

/**
 * The moderators' tools must cost what a page costs, not what the tables hold:
 * with 60 000 open reports on 20 000 things among 200 000 resolved ones, 100 000
 * logged decisions and 3 000 moderated reviews among 30 000, the queue reads only
 * the open reports, and the log, a person's history, the author's notice and the
 * list of moderated content are served from their indexes.
 */
const ctx = useTestApp();
const sql = sqlFor(ctx);
const m = moderationFor(ctx);

const THINGS = 20_000;
const REPORTS_PER_THING = 3;
const OPEN = THINGS * REPORTS_PER_THING;
const RESOLVED = 200_000;
const ACTIONS = 100_000;
const FILMS = 100;
const PEOPLE = 300;

type PlanNode = {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  Plans?: PlanNode[];
};
type Plan = { 'Execution Time': number; Plan: PlanNode };
const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];

/** `SHOW_PLANS=1 npx vitest run … --reporter=verbose` prints what each query read. */
function show(name: string, plan: Plan) {
  if (!process.env.SHOW_PLANS) return;
  const reads = flatten(plan.Plan)
    .filter((node) => node['Relation Name'] || node['Index Name'])
    .map(
      (node) =>
        `  ${node['Node Type']} ${node['Index Name'] ?? node['Relation Name']}: ${node['Actual Rows']} rows × ${node['Actual Loops']}`,
    );
  console.log([`${name}: ${plan['Execution Time'].toFixed(1)} ms`, ...reads].join('\n'));
}

/** Rows a plan read from `table` or through the named index (all loops). */
function rowsRead(plan: Plan, match: { table?: string; index?: string }): number {
  return flatten(plan.Plan)
    .filter(
      (node) =>
        (match.table && node['Relation Name'] === match.table && !node['Index Name']) ||
        (match.index && node['Index Name'] === match.index),
    )
    .reduce((sum, node) => sum + node['Actual Rows'] * node['Actual Loops'], 0);
}

const usesIndex = (plan: Plan, index: string) =>
  flatten(plan.Plan).some((node) => node['Index Name'] === index);
const seqScans = (plan: Plan, table: string) =>
  flatten(plan.Plan).filter(
    (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === table,
  );

const dialect = new PgDialect();

/** Runs a repository read under EXPLAIN ANALYZE and returns the plan of its (last) query. */
async function explain(run: (db: DbExecutor) => Promise<unknown>): Promise<Plan> {
  let plan: Plan | undefined;
  const capture = {
    execute: async (query: SQL) => {
      const { sql: text, params } = dialect.sqlToQuery(query);
      const result = await ctx().database.pool.query(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${text}`,
        params,
      );
      plan = result.rows[0]['QUERY PLAN'][0];
      return { rows: [{ n: 0 }] };
    },
  } as unknown as DbExecutor;
  await run(capture);
  return plan!;
}

let reporterId: string;
let someTarget: string;
let someModerated: string;
let someHidden: string[];

beforeAll(async () => {
  const tag = `mperf${process.pid}`;
  await sql(
    `INSERT INTO users (username, email)
     SELECT $1 || '_' || g, $1 || '_' || g || '@example.test' FROM generate_series(1, $2::int) g`,
    [tag, PEOPLE],
  );
  const [pool] = await sql<{ ids: string[] }>(
    `SELECT array_agg(id ORDER BY username) AS ids FROM users WHERE username LIKE $1 || '\\_%'`,
    [tag],
  );
  const people = pool!.ids;
  reporterId = people[0]!;
  someTarget = people[1]!;

  // Open reports: THINGS things, three people each (distinct, so the unique index holds).
  await sql(
    `WITH ents AS (SELECT g AS i, gen_random_uuid() AS id FROM generate_series(1, $2::int) g)
     INSERT INTO reports (reporter_id, entity_type, entity_id, entity_owner_id, reason, snapshot, created_at)
     SELECT ($1::uuid[])[1 + ((e.i * 3 + k) % $3::int)], 'review', e.id, ($1::uuid[])[1 + (e.i % $3::int)],
            (ARRAY['spam', 'hate', 'harassment'])[1 + ((e.i + k) % 3)],
            jsonb_build_object('label', 'Review ' || e.i, 'excerpt', 'An excerpt'),
            now() - e.i * interval '1 minute'
     FROM ents e CROSS JOIN generate_series(0, 2) k`,
    [people, THINGS, PEOPLE],
  );
  // Resolved ones: the history a long-running site accumulates.
  await sql(
    `INSERT INTO reports (reporter_id, entity_type, entity_id, entity_owner_id, reason, snapshot, status,
                          resolved_at, created_at)
     SELECT ($1::uuid[])[1 + (g % $3::int)], 'review', gen_random_uuid(), ($1::uuid[])[1 + ((g + 1) % $3::int)],
            'spam', '{}'::jsonb, 'dismissed', now() - g * interval '1 minute',
            now() - g * interval '1 minute' - interval '1 hour'
     FROM generate_series(1, $2::int) g`,
    [people, RESOLVED, PEOPLE],
  );
  // The decision log.
  await sql(
    `INSERT INTO moderation_actions (moderator_id, action, entity_type, entity_id, target_user_id, subject, created_at)
     SELECT ($1::uuid[])[1 + (g % 5)], (ARRAY['hide', 'dismiss', 'warn'])[1 + (g % 3)],
            CASE WHEN g % 3 = 2 THEN 'user' ELSE 'review' END, gen_random_uuid(),
            ($1::uuid[])[1 + (g % $3::int)], '{"label":"x","path":null}'::jsonb,
            now() - g * interval '30 seconds'
     FROM generate_series(1, $2::int) g`,
    [people, ACTIONS, PEOPLE],
  );
  // Reviews: FILMS works × PEOPLE people; every tenth is hidden or removed by a logged decision.
  await sql(
    `INSERT INTO media (kind, slug, title, release_year)
     SELECT 'film', $1 || '-film-' || g, 'Film ' || g, 2000 FROM generate_series(1, $2::int) g`,
    [tag, FILMS],
  );
  await sql(
    `INSERT INTO reviews (user_id, media_id, body, moderation_state)
     SELECT u.id, f.id, 'A review of ' || f.title,
            CASE WHEN (row_number() OVER ()) % 10 = 0 THEN
                   CASE WHEN (row_number() OVER ()) % 20 = 0 THEN 'removed' ELSE 'hidden' END
                 ELSE 'visible' END
     FROM users u CROSS JOIN media f
     WHERE u.username LIKE $1 || '\\_%' AND f.slug LIKE $1 || '-film-%'`,
    [tag],
  );
  await sql(
    `INSERT INTO moderation_actions (moderator_id, action, entity_type, entity_id, target_user_id, subject, created_at)
     SELECT $1::uuid, CASE WHEN moderation_state = 'removed' THEN 'remove' ELSE 'hide' END,
            'review', id, user_id, '{"label":"Review","path":null}'::jsonb, now() - random() * interval '30 days'
     FROM reviews WHERE moderation_state <> 'visible'`,
    [people[2]],
  );
  const hidden = await sql<{ id: string }>(
    `SELECT id FROM reviews WHERE moderation_state <> 'visible' LIMIT 20`,
  );
  someHidden = hidden.map((row) => row.id);
  someModerated = someHidden[0]!;
  for (const table of ['reports', 'moderation_actions', 'reviews', 'users', 'media']) {
    await sql(`ANALYZE ${table}`);
  }
}, 240_000);

describe('the tools at volume', () => {
  it('has the volume it claims', async () => {
    const [row] = await sql<{
      open: number;
      resolved: number;
      actions: number;
      moderated: number;
      reviews: number;
    }>(
      `SELECT (SELECT count(*) FROM reports WHERE status = 'open')::int AS open,
              (SELECT count(*) FROM reports WHERE status <> 'open')::int AS resolved,
              (SELECT count(*) FROM moderation_actions)::int AS actions,
              (SELECT count(*) FROM reviews WHERE moderation_state <> 'visible')::int AS moderated,
              (SELECT count(*) FROM reviews)::int AS reviews`,
    );
    expect(row!.open).toBeGreaterThanOrEqual(OPEN);
    expect(row!.resolved).toBeGreaterThanOrEqual(RESOLVED);
    expect(row!.actions).toBeGreaterThanOrEqual(ACTIONS);
    expect(row!.reviews).toBeGreaterThanOrEqual(FILMS * PEOPLE);
    expect(row!.moderated).toBeGreaterThanOrEqual((FILMS * PEOPLE) / 10 - 1);
  });

  it('the queue reads the open reports only, never the resolved history, and answers in well under a second', async () => {
    const plan = await explain((db) =>
      moderationRepository.casePage(db, { sort: 'oldest', after: null, limit: 20 }),
    );
    show('queue, oldest first', plan);
    expect(usesIndex(plan, 'reports_open_entity_idx')).toBe(true);
    expect(seqScans(plan, 'reports')).toEqual([]);
    const read = rowsRead(plan, { index: 'reports_open_entity_idx' });
    expect(read).toBeLessThanOrEqual(OPEN * 1.05);
    expect(plan['Execution Time']).toBeLessThan(1500);
  });

  it('the queue sorted by the most reported, and one narrowed by reason, cost the same', async () => {
    for (const [name, options] of [
      ['most reported', { sort: 'most_reported' as const }],
      ['by reason', { sort: 'oldest' as const, reason: 'hate' as const }],
      ['by kind', { sort: 'oldest' as const, entityType: 'review' as const }],
    ] as const) {
      const plan = await explain((db) =>
        moderationRepository.casePage(db, { ...options, after: null, limit: 20 }),
      );
      show(`queue ${name}`, plan);
      expect(seqScans(plan, 'reports'), name).toEqual([]);
      expect(rowsRead(plan, { index: 'reports_open_entity_idx' }), name).toBeLessThanOrEqual(
        OPEN * 1.05,
      );
      expect(plan['Execution Time'], name).toBeLessThan(2000);
    }
  });

  it('a person’s hourly cap is counted from their own reports, not the table', async () => {
    const plan = await explain((db) => moderationRepository.reportsSince(db, reporterId, 3600));
    show('reports since', plan);
    expect(usesIndex(plan, 'reports_reporter_idx')).toBe(true);
    expect(rowsRead(plan, { index: 'reports_reporter_idx' })).toBeLessThan(2000);
    expect(seqScans(plan, 'reports')).toEqual([]);
  });

  it('one thing’s reports and history come from their indexes', async () => {
    const [thing] = await sql<{ entity_id: string }>(
      `SELECT entity_id FROM reports WHERE status = 'open' LIMIT 1`,
    );
    const reports = await explain((db) =>
      moderationRepository.reportsOf(db, 'review', thing!.entity_id, 100),
    );
    show('reports of a thing', reports);
    expect(usesIndex(reports, 'reports_entity_idx')).toBe(true);
    expect(rowsRead(reports, { index: 'reports_entity_idx' })).toBeLessThan(10);

    const history = await explain((db) =>
      moderationRepository.actionPage(db, {
        entityType: 'review',
        entityId: someModerated,
        after: null,
        limit: 50,
      }),
    );
    show('history of a thing', history);
    expect(usesIndex(history, 'moderation_actions_entity_idx')).toBe(true);
    expect(rowsRead(history, { index: 'moderation_actions_entity_idx' })).toBeLessThan(10);
  });

  it('the log, newest first, and a person’s history read about one page of rows', async () => {
    const recent = await explain((db) =>
      moderationRepository.actionPage(db, { after: null, limit: 20 }),
    );
    show('the log', recent);
    expect(usesIndex(recent, 'moderation_actions_recent_idx')).toBe(true);
    expect(rowsRead(recent, { index: 'moderation_actions_recent_idx' })).toBeLessThanOrEqual(25);

    const person = await explain((db) =>
      moderationRepository.actionPage(db, { targetUserId: someTarget, after: null, limit: 20 }),
    );
    show('a person’s history', person);
    expect(usesIndex(person, 'moderation_actions_target_idx')).toBe(true);
    expect(rowsRead(person, { index: 'moderation_actions_target_idx' })).toBeLessThanOrEqual(25);

    const deep = await explain((db) =>
      moderationRepository.actionPage(db, {
        after: { at: new Date(Date.now() - 20 * 86_400_000).toISOString(), id: someTarget },
        limit: 20,
      }),
    );
    show('the log, a deep page', deep);
    expect(rowsRead(deep, { index: 'moderation_actions_recent_idx' })).toBeLessThanOrEqual(25);
  });

  it('an author’s notices for a page of their things come from one indexed lookup', async () => {
    const plan = await explain((db) => moderationRepository.notices(db, 'review', someHidden));
    show('notices', plan);
    expect(usesIndex(plan, 'moderation_actions_entity_idx')).toBe(true);
    expect(rowsRead(plan, { index: 'moderation_actions_entity_idx' })).toBeLessThan(200);
  });

  it('the list of moderated content reads the moderated rows, not all reviews', async () => {
    const plan = await explain((db) =>
      moderationRepository.contentPage(db, { type: 'review', after: null, limit: 20 }),
    );
    show('moderated content', plan);
    expect(usesIndex(plan, 'reviews_moderated_idx')).toBe(true);
    expect(seqScans(plan, 'reviews')).toEqual([]);
    expect(rowsRead(plan, { index: 'reviews_moderated_idx' })).toBeLessThanOrEqual(
      (FILMS * PEOPLE) / 10 + 50,
    );
    expect(plan['Execution Time']).toBeLessThan(1500);
  });

  it('the overview counts through the small indexes', async () => {
    const plan = await explain((db) => moderationRepository.overview(db));
    show('overview', plan);
    // (Comments and lists are empty here, so the planner may fairly scan them.)
    expect(seqScans(plan, 'reviews')).toEqual([]);
    expect(usesIndex(plan, 'reviews_moderated_idx')).toBe(true);
    expect(plan['Execution Time']).toBeLessThan(2500);
  });

  it('the endpoints that use them answer correctly at this size', async () => {
    const mod = await m.staff();
    const queue = await m.cases(mod, '?limit=50');
    expect(queue.items).toHaveLength(50);
    expect(queue.nextCursor).not.toBeNull();
    expect(queue.items[0]!.reportCount).toBe(REPORTS_PER_THING);
    const log = await m.as(mod).get('/v1/admin/actions?limit=20');
    expect(log.statusCode).toBe(200);
    const content = await m.as(mod).get('/v1/admin/content?limit=20&type=review');
    expect(content.statusCode).toBe(200);
    expect(content.json().items).toHaveLength(20);
  });
});
