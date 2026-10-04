import type { MergeResult } from '@rewatch/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

/**
 * A merge touches every row that points at the duplicate, so its cost follows how
 * popular the duplicate was: with 20 000 people who tracked it (10 000 of whom also
 * tracked the survivor), as many diary entries and activities, thousands of reviews
 * and list entries, one merge is one transaction of set-based statements and takes
 * seconds, not minutes.
 */
const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

const PEOPLE = 20_000;
const BOTH = 10_000;
const REVIEWS = 3_000;
const REVIEW_COLLISIONS = 1_000;
const LISTS = 3_000;

let moderator: SignedUpUser;
let from: string;
let into: string;

beforeAll(async () => {
  moderator = await signup(ctx().app);
  await sql(`UPDATE users SET role = 'moderator' WHERE id = $1`, [moderator.id]);
  [from, into] = [await works.film(), await works.film()];
  await sql(
    `INSERT INTO users (username, email)
     SELECT 'm' || substr(md5(g::text), 1, 10), 'm' || substr(md5(g::text), 1, 10) || '@example.test'
     FROM generate_series(1, $1::int) g`,
    [PEOPLE],
  );
  await sql(
    `CREATE TEMP TABLE crowd AS SELECT id, row_number() OVER (ORDER BY id) AS rn FROM users WHERE username LIKE 'm%' AND email LIKE '%@example.test' AND username <> $1 AND length(username) = 11`,
    [moderator.username],
  );
  // Everybody rated the duplicate; the first half rated the survivor too.
  await sql(
    `INSERT INTO user_media (user_id, media_id, rating, rated_at, status, status_changed_at, completion_count)
     SELECT id, $1::uuid, 10 * (1 + rn % 10), now() - (rn % 30) * interval '1 day', 'completed', now(), 1 FROM crowd`,
    [from],
  );
  await sql(
    `INSERT INTO user_media (user_id, media_id, rating, rated_at, status, status_changed_at, completion_count)
     SELECT id, $1::uuid, 10 * (1 + (rn + 3) % 10), now() - (rn % 20) * interval '1 day', 'completed', now(), 1
     FROM crowd WHERE rn <= $2::int`,
    [into, BOTH],
  );
  await sql(
    `INSERT INTO diary_entries (user_id, media_id, consumed_on)
     SELECT id, $1::uuid, current_date - (rn % 300)::int FROM crowd`,
    [from],
  );
  await sql(
    `INSERT INTO backlog_items (user_id, media_id, position)
     SELECT id, $1::uuid, 'a' || rn FROM crowd WHERE rn % 4 = 0`,
    [from],
  );
  await sql(
    `INSERT INTO activities (actor_id, verb, entity_id, media_id, dedupe_key)
     SELECT id, 'rated', $1::uuid, $1::uuid, 'rated:' || id::text || ':' || $1::text FROM crowd`,
    [from],
  );
  await sql(
    `INSERT INTO activities (actor_id, verb, entity_id, media_id, dedupe_key)
     SELECT id, 'rated', $1::uuid, $1::uuid, 'rated:' || id::text || ':' || $1::text FROM crowd WHERE rn <= $2::int`,
    [into, BOTH],
  );
  await sql(
    `INSERT INTO reviews (user_id, media_id, body, published_at)
     SELECT id, $1::uuid, 'On the duplicate', now() - (rn % 50) * interval '1 day' FROM crowd WHERE rn <= $2::int`,
    [from, REVIEWS],
  );
  await sql(
    `INSERT INTO reviews (user_id, media_id, body)
     SELECT id, $1::uuid, 'On the survivor' FROM crowd WHERE rn <= $2::int`,
    [into, REVIEW_COLLISIONS],
  );
  await sql(
    `INSERT INTO lists (owner_id, slug, title, item_count)
     SELECT id, 'l' || rn, 'List ' || rn, CASE WHEN rn % 3 = 0 THEN 2 ELSE 1 END
     FROM crowd WHERE rn <= $1::int`,
    [LISTS],
  );
  await sql(
    `INSERT INTO list_items (list_id, media_id, position)
     SELECT l.id, $1::uuid, 'a' FROM lists l WHERE l.slug LIKE 'l%'`,
    [from],
  );
  await sql(
    `INSERT INTO list_items (list_id, media_id, position)
     SELECT l.id, $1::uuid, 'b' FROM lists l
     WHERE l.slug LIKE 'l%' AND substr(l.slug, 2)::int % 3 = 0`,
    [into],
  );
  await ctx().app.services.tracking.reconcile();
  for (const table of [
    'user_media',
    'diary_entries',
    'backlog_items',
    'activities',
    'reviews',
    'lists',
    'list_items',
  ]) {
    await sql(`ANALYZE ${table}`);
  }
}, 300_000);

describe('merging a popular duplicate', () => {
  it('has the volume it claims', async () => {
    const [row] = await sql<{ tracked: number; both: number }>(
      `SELECT (SELECT count(*) FROM user_media WHERE media_id = $1)::int AS tracked,
              (SELECT count(*) FROM user_media WHERE media_id = $2)::int AS both`,
      [from, into],
    );
    expect(row!.tracked).toBeGreaterThanOrEqual(PEOPLE - 1);
    expect(row!.both).toBe(BOTH);
  });

  it('moves it all in seconds, with the collisions resolved and the numbers right', async () => {
    const started = Date.now();
    const res = await as(moderator).post('/v1/admin/catalog/media/merge', {
      fromId: from,
      intoId: into,
    });
    const elapsed = Date.now() - started;
    expect(res.statusCode, res.body).toBe(200);
    if (process.env.SHOW_PLANS) console.log(`merge of ${PEOPLE} trackers: ${elapsed} ms`);
    expect(elapsed).toBeLessThan(20_000);

    const done = res.json<MergeResult>();
    expect(done.counts.trackers).toBeGreaterThanOrEqual(PEOPLE - 1);
    expect(done.counts.trackerCollisions).toBe(BOTH);
    expect(done.counts.reviewCollisions).toBe(REVIEW_COLLISION_COUNT());

    const count = async (query: string) => (await sql<{ n: number }>(query))[0]!.n;
    expect(
      await count(`SELECT count(*)::int AS n FROM user_media WHERE media_id = '${from}'`),
    ).toBe(0);
    expect(
      await count(`SELECT count(*)::int AS n FROM user_media WHERE media_id = '${into}'`),
    ).toBeGreaterThanOrEqual(PEOPLE - 1);
    // Nothing is counted twice, and a second pass of the repair finds nothing to fix.
    expect(await ctx().app.services.tracking.reconcile()).toMatchObject({ stats: 0 });
    const [stats] = await sql<{ rating_count: number }>(
      `SELECT rating_count FROM media_stats WHERE media_id = $1`,
      [into],
    );
    expect(stats!.rating_count).toBeGreaterThanOrEqual(PEOPLE - 1);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM reviews WHERE media_id = '${into}' AND deleted_at IS NULL`,
      ),
    ).toBe(REVIEWS);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM activities WHERE verb = 'rated' AND entity_id = '${into}'`,
      ),
    ).toBeGreaterThanOrEqual(PEOPLE - 1);
  });
});

function REVIEW_COLLISION_COUNT() {
  return REVIEW_COLLISIONS;
}
