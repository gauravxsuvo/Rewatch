import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/db/client';
import { notificationRepository } from '../src/modules/notifications/repository';
import { useTestApp } from './support/app';
import type { SignedUpUser } from './support/auth';
import { sqlFor } from './support/client';
import { notificationsFor } from './support/notifications';

/**
 * Opening the notification centre and the badge must cost what a page costs, not
 * what the table holds: with a viewer who has 30 000 notifications among 150 000,
 * both are served from the recipient's index and read about one page of rows.
 */
const ctx = useTestApp();
const sql = sqlFor(ctx);
const n = notificationsFor(ctx);

const PAGE = 20;
const MINE = 30_000;
const OTHERS = 150;
const PER_OTHER = 800;

type PlanNode = {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  Plans?: PlanNode[];
};
const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];

/** `SHOW_PLANS=1 npm test …` prints what each query read, for tuning. */
function show(name: string, plan: { 'Execution Time': number; Plan: PlanNode }) {
  if (!process.env.SHOW_PLANS) return;
  const reads = flatten(plan.Plan)
    .filter((node) => node['Relation Name'] || node['Index Name'])
    .map(
      (node) =>
        `  ${node['Node Type']} ${node['Index Name'] ?? node['Relation Name']}: ${node['Actual Rows']} rows × ${node['Actual Loops']}`,
    );
  console.log([`${name}: ${plan['Execution Time'].toFixed(1)} ms`, ...reads].join('\n'));
}

let viewer: SignedUpUser;
let heavyReader: SignedUpUser;

beforeAll(async () => {
  [viewer, heavyReader] = (await n.users(2)) as [SignedUpUser, SignedUpUser];
  const tag = `nperf${process.pid}`;
  await sql(
    `INSERT INTO users (username, email)
     SELECT $1 || '_' || g, $1 || '_' || g || '@example.test' FROM generate_series(1, $2::int) g`,
    [tag, OTHERS + 20],
  );
  // The viewer's own: mostly follows, plus likes of reviews that exist, a tenth of them unread.
  const film = await n.works.film();
  const [review] = await sql<{ id: string }>(
    `INSERT INTO reviews (user_id, media_id, body) VALUES ($1, $2, 'A review') RETURNING id`,
    [viewer.id, film],
  );
  // (`random()` is drawn in the select list, once per row; in a WHERE it would be re-evaluated per scanned row.)
  await sql(
    `WITH pool AS (
       SELECT array_agg(id) AS ids
       FROM (SELECT id FROM users WHERE username LIKE $4 || '\\_%' ORDER BY username LIMIT 20) u),
     ins AS (
       INSERT INTO notifications (recipient_id, type, entity_type, entity_id, group_key, actor_count,
                                  created_at, bumped_at, read_at)
       SELECT $1::uuid,
              CASE WHEN g % 5 = 0 THEN 'review_like' ELSE 'follow' END,
              CASE WHEN g % 5 = 0 THEN 'review' ELSE 'user' END,
              CASE WHEN g % 5 = 0 THEN $2::uuid ELSE $1::uuid END,
              'k' || g, 1,
              now() - g * interval '1 minute', now() - g * interval '1 minute',
              CASE WHEN g % 10 = 0 THEN NULL ELSE now() END
       FROM generate_series(1, $3::int) g
       RETURNING id)
     INSERT INTO notification_actors (notification_id, actor_id)
     SELECT ins.id, pool.ids[1 + (random() * 19)::int] FROM ins CROSS JOIN pool`,
    [viewer.id, review!.id, MINE, tag],
  );
  // Everyone else's, which a scan would have to wade through.
  await sql(
    `WITH ins AS (
       INSERT INTO notifications (recipient_id, type, entity_type, entity_id, group_key, actor_count,
                                  created_at, bumped_at)
       SELECT u.id, 'follow', 'user', u.id, 'k' || g, 1,
              now() - g * interval '1 minute', now() - g * interval '1 minute'
       FROM users u CROSS JOIN generate_series(1, $2::int) g
       WHERE u.username LIKE $1 || '\\_%' AND u.username <> $1 || '_1'
       RETURNING id)
     INSERT INTO notification_actors (notification_id, actor_id) SELECT id, $3::uuid FROM ins`,
    [tag, PER_OTHER, heavyReader.id],
  );
  // A reader whose recent history is long and read, with a few unread among it.
  await n.seed(heavyReader, viewer, 20_000, { prefix: 'old', read: true, spacingSeconds: 60 });
  await n.seed(heavyReader, viewer, 7, { prefix: 'new' });
  for (const table of ['notifications', 'notification_actors', 'users', 'reviews']) {
    await sql(`ANALYZE ${table}`);
  }
}, 180_000);

const dialect = new PgDialect();

/** Runs a repository read under EXPLAIN ANALYZE and returns its plan. */
async function explain(run: (db: DbExecutor) => Promise<unknown>) {
  let plan: { 'Execution Time': number; Plan: PlanNode } | undefined;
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

const page = (viewerId: string, options: { unreadOnly?: boolean; cursor?: boolean } = {}) =>
  explain((db) =>
    notificationRepository.page(db, {
      viewerId,
      unreadOnly: options.unreadOnly ?? false,
      after: options.cursor
        ? { at: new Date(Date.now() - 10_000 * 60_000).toISOString(), id: viewer.id }
        : null,
      limit: PAGE,
    }),
  );

describe('the notification centre at volume', () => {
  it('has the volume it claims', async () => {
    const [row] = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`);
    expect(row!.n).toBeGreaterThanOrEqual(MINE + OTHERS * PER_OTHER);
  });

  for (const [name, options] of [
    ['the first page', {}],
    ['a deep page', { cursor: true }],
    ['the unread ones', { unreadOnly: true }],
  ] as const) {
    it(`serves ${name} from the recipient's index, reading about a page`, async () => {
      const planned = await page(viewer.id, options);
      show(name, planned);
      const { Plan, 'Execution Time': ms } = planned;
      const nodes = flatten(Plan);
      expect(
        nodes.filter(
          (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'notifications',
        ),
      ).toEqual([]);
      const probes = nodes.filter(
        (node) =>
          node['Relation Name'] === 'notifications' &&
          node['Index Name']?.startsWith('notifications_'),
      );
      expect(probes.length).toBeGreaterThan(0);
      expect(probes.some((node) => /_(recipient|unread)_idx$/.test(node['Index Name']!))).toBe(
        true,
      );
      // Each notification read is a few index lookups; stopping at a page means far fewer rows than the table has.
      const rowsRead = probes.reduce(
        (sum, node) => sum + node['Actual Rows'] * node['Actual Loops'],
        0,
      );
      expect(rowsRead, name).toBeLessThan(PAGE * 20);
      expect(ms, name).toBeLessThan(200);
    });
  }

  it('counts the badge from the unread index and stops at the cap', async () => {
    const planned = await explain((db) => notificationRepository.unreadCount(db, viewer.id, 99));
    show('the badge', planned);
    const { Plan, 'Execution Time': ms } = planned;
    const nodes = flatten(Plan);
    expect(
      nodes.filter(
        (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'notifications',
      ),
    ).toEqual([]);
    expect(nodes.some((node) => node['Index Name'] === 'notifications_unread_idx')).toBe(true);
    const rowsRead = nodes
      .filter((node) => node['Index Name'] === 'notifications_unread_idx')
      .reduce((sum, node) => sum + node['Actual Rows'] * node['Actual Loops'], 0);
    expect(rowsRead).toBeLessThan(300);
    expect(ms).toBeLessThan(200);
  });

  it('finds the few unread among a long read history without walking it', async () => {
    const planned = await page(heavyReader.id, { unreadOnly: true });
    show('few unread among many read', planned);
    const { Plan } = planned;
    const rowsRead = flatten(Plan)
      .filter((node) => node['Relation Name'] === 'notifications')
      .reduce((sum, node) => sum + node['Actual Rows'] * node['Actual Loops'], 0);
    expect(rowsRead).toBeLessThan(200);
  });

  it('returns the same page through the API as the repository does', async () => {
    const api = await n.items(viewer, `?limit=${PAGE}`);
    expect(api).toHaveLength(PAGE);
    expect(api.map((item) => item.at)).toEqual([...api.map((item) => item.at)].sort().reverse());
    const unread = await n.items(viewer, `?limit=${PAGE}&unread=true`);
    expect(unread.every((item) => !item.read)).toBe(true);
    expect((await n.unread(viewer)).count).toBe(99);
  });
});
