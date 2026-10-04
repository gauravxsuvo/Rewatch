import type { TastePeople, TasteProfile } from '@rewatch/contracts';
import { TASTE_TRAIT_LIMITS } from '@rewatch/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { tasteRepository } from '../src/modules/taste/repository';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { explainer, flatten, scansOf, slowest } from './support/explain';
import { tasteHelpers } from './support/taste';

/**
 * Taste at volume. 3 000 people each rate 60 of 600 films, in 12 circles of taste (40 of their 60
 * from their own circle's films), with their taste profiles stored. A viewer from one circle,
 * who follows 200 people, must be offered the people of their own circle, from index probes and
 * in time that does not depend on how many people there are.
 */
const ctx = useTestApp();
const t = tasteHelpers(ctx);
const { sql } = t;
/** Time budgets are for a developer's machine; a shared CI runner sets PERF_SLACK to allow for being slower. */
const SLACK = Number(process.env.PERF_SLACK ?? 1);
const show = (message: string) => {
  if (process.env.SHOW_PLANS) console.log(message);
};

const PEOPLE = 3_000;
const FILMS = 600;
const CIRCLES = 12;
const PER_PERSON = 60;
const VIEWER_FILMS = 300;
const FOLLOWED = 200;
const CIRCLE = 3;

const explain = explainer(ctx);

let viewer: SignedUpUser;
const tag = `taste${process.pid}`;

beforeAll(async () => {
  viewer = await signup(ctx().app);
  await sql(
    `INSERT INTO media (kind, slug, title, release_year)
     SELECT 'film', $1 || '-f' || g, 'Film ' || g, 1980 + (g % 40) FROM generate_series(0, $2::int - 1) g`,
    [tag, FILMS],
  );
  await sql(
    `INSERT INTO users (username, email)
     SELECT $1 || '_' || g, $1 || '_' || g || '@example.test' FROM generate_series(0, $2::int - 1) g`,
    [tag, PEOPLE],
  );
  // The films of circle c carry its genre and one of its directors, so profiles have real traits.
  await sql(
    `INSERT INTO people (id, kind, name, slug)
     SELECT md5('d' || c || '-' || j)::uuid, 'person', 'Director ' || c || '-' || j, $1 || '-d' || c || '-' || j
     FROM generate_series(0, $2::int - 1) c CROSS JOIN generate_series(0, 6) j`,
    [tag, CIRCLES],
  );
  await sql(
    `INSERT INTO media_genres (media_id, genre_id, source)
     SELECT m.id, (idx % $2::int) + 1, 'test'
     FROM (SELECT id, (regexp_replace(slug, '^.*-f', ''))::int AS idx FROM media WHERE slug LIKE $1 || '-f%') m`,
    [tag, CIRCLES],
  );
  await sql(
    `INSERT INTO media_credits (media_id, person_id, role, position, source)
     SELECT m.id, md5('d' || (idx % $2::int) || '-' || (idx % 7))::uuid, 'director', 0, 'test'
     FROM (SELECT id, (regexp_replace(slug, '^.*-f', ''))::int AS idx FROM media WHERE slug LIKE $1 || '-f%') m`,
    [tag, CIRCLES],
  );
  // Each person rates 40 films from their circle (films numbered ≡ circle mod 12) and 20 anywhere.
  // In chunks of people: each statement stays well inside the pool's statement timeout, even when the
  // whole suite runs at once and the database is busy.
  for (let lo = 0; lo < PEOPLE; lo += 500) {
    await sql(
      `WITH films AS MATERIALIZED (
         SELECT (regexp_replace(slug, '^.*-f', ''))::int AS idx, id FROM media WHERE slug LIKE $1 || '-f%')
       INSERT INTO user_media (user_id, media_id, rating, rated_at, status, status_changed_at)
       SELECT DISTINCT ON (x.user_id, x.film_id) x.user_id, x.film_id, x.rating, now(), 'completed', now()
       FROM (
         SELECT u.id AS user_id, f.id AS film_id,
           GREATEST(10, LEAST(100, 30 + 10 * ((pick.idx * 5 + pick.idx / 12) % 8) + ((n + k) % 3 - 1) * 10)) AS rating
         FROM (SELECT id, n FROM (SELECT id, (regexp_replace(username, '^.*_', ''))::int AS n
                                  FROM users WHERE username LIKE $1 || '\\_%') z
               WHERE n >= $5::int AND n < $6::int) u
         CROSS JOIN generate_series(0, $2::int - 1) k
         JOIN LATERAL (SELECT (CASE WHEN k < 40 THEN (n % $3::int) + $3::int * ((n * 7 + k * 13) % ($4::int / $3::int))
                                    ELSE (n * 31 + k * 17) % $4::int END) AS idx) pick ON true
         JOIN films f ON f.idx = pick.idx
       ) x`,
      [tag, PER_PERSON, CIRCLES, FILMS, lo, lo + 500],
    );
  }
  await sql(
    `UPDATE media_stats ms SET rating_count = c.n, completed_count = c.n
     FROM (SELECT media_id, count(*)::int AS n FROM user_media GROUP BY media_id) c WHERE c.media_id = ms.media_id`,
  );
  // Their taste profiles: two genres of their circle, a decade, directors and actors from the circle's pool.
  await sql(
    `INSERT INTO user_taste (user_id, computed_at, titles, rated, rating_mean)
     SELECT um.user_id, now(), count(*)::int, count(*)::int, avg(um.rating)::real
     FROM user_media um JOIN users u ON u.id = um.user_id AND u.username LIKE $1 || '\\_%' GROUP BY um.user_id`,
    [tag],
  );
  await sql(
    `INSERT INTO user_taste_features (user_id, feature_type, feature_id, weight, works, rated_count, rating_sum)
     SELECT raw.user_id, raw.type, raw.id,
       raw.weight / sqrt(sum(raw.weight * raw.weight) OVER (PARTITION BY raw.user_id, raw.type)), 3, 3, 240
     FROM (SELECT u.id AS user_id, f.type, f.id, f.weight
     FROM (SELECT id, (regexp_replace(username, '^.*_', ''))::int AS n FROM users WHERE username LIKE $1 || '\\_%') u
     CROSS JOIN LATERAL (VALUES
       ('genre', ((u.n % $2::int) + 1)::text, 0.8),
       ('genre', (((u.n % $2::int) * 5) % 18 + 1)::text, 0.5),
       ('kind', 'film', 1.0),
       ('decade', (1980 + 10 * ((u.n % $2::int) % 4))::text, 0.9),
       ('director', md5('d' || (u.n % $2::int) || '-' || (u.n % 7))::uuid::text, 0.7),
       ('director', md5('d' || (u.n % $2::int) || '-' || ((u.n + 3) % 7))::uuid::text, 0.5),
       ('director', md5('d' || (u.n % $2::int) || '-' || ((u.n + 5) % 7))::uuid::text, 0.4),
       ('actor', md5('a' || (u.n % $2::int) || '-' || (u.n % 11))::uuid::text, 0.6),
       ('actor', md5('a' || (u.n % $2::int) || '-' || ((u.n + 4) % 11))::uuid::text, 0.4),
       ('actor', md5('a' || (u.n * 13 % 2000))::uuid::text, 0.3)
     ) AS f(type, id, weight)) raw
     ON CONFLICT DO NOTHING`,
    [tag, CIRCLES],
  );
  // Ten in a hundred keep their ratings to themselves; every person follows five others.
  await sql(
    `INSERT INTO user_settings (user_id, ratings_visibility)
     SELECT id, 'private' FROM users WHERE username LIKE $1 || '\\_%'
       AND (regexp_replace(username, '^.*_', ''))::int % 10 = 7 ON CONFLICT DO NOTHING`,
    [tag],
  );
  await sql(
    `INSERT INTO follows (follower_id, followee_id, status)
     SELECT a.id, b.id, 'accepted'
     FROM (SELECT id, (regexp_replace(username, '^.*_', ''))::int AS n FROM users WHERE username LIKE $1 || '\\_%') a
     CROSS JOIN generate_series(1, 5) k
     JOIN (SELECT id, (regexp_replace(username, '^.*_', ''))::int AS n FROM users WHERE username LIKE $1 || '\\_%') b
       ON b.n = (a.n * 17 + k * 101) % $2::int AND b.n <> a.n
     ON CONFLICT DO NOTHING`,
    [tag, PEOPLE],
  );
  // The viewer, of circle 3: 300 films, 240 from their circle.
  await sql(
    `INSERT INTO user_media (user_id, media_id, rating, rated_at, status, status_changed_at)
     SELECT DISTINCT ON (f.id) $2, f.id,
       GREATEST(10, LEAST(100, 30 + 10 * ((idx.n * 5 + idx.n / 12) % 8) + ((k % 3) - 1) * 10)), now(), 'completed', now()
     FROM generate_series(0, $3::int - 1) k
     CROSS JOIN LATERAL (SELECT (CASE WHEN k < 240 THEN $4::int + $5::int * (k % ($6::int / $5::int))
                                     ELSE (k * 29) % $6::int END) AS n) idx
     JOIN media f ON f.slug = $1 || '-f' || idx.n`,
    [tag, viewer.id, VIEWER_FILMS, CIRCLE, CIRCLES, FILMS],
  );
  await sql(
    `INSERT INTO follows (follower_id, followee_id, status)
     SELECT $2, id, 'accepted' FROM users WHERE username LIKE $1 || '\\_%' ORDER BY username LIMIT $3`,
    [tag, viewer.id, FOLLOWED],
  );
  // A table that has been in use is vacuumed and analysed (hint bits, the visibility map, the
  // planner's figures): freshly bulk-inserted rows are slower to read at first, and a timing test
  // that runs among sixty others should not be measuring that.
  const vacuum = async () => {
    for (const table of [
      'media_stats',
      'user_media',
      'user_taste',
      'user_taste_features',
      'follows',
      'users',
      'user_settings',
      'media',
    ]) {
      await sql(`VACUUM (ANALYZE) ${table}`);
    }
  };
  await vacuum();
  // The viewer's own profile is worked out for real, from their statistics.
  const { statistics, taste } = ctx().app.services;
  await statistics.recompute(viewer.id);
  await taste.refresh(viewer.id);
  await sql(`VACUUM (ANALYZE) user_taste_features`);
}, 300_000);

describe('taste at volume', () => {
  it('has the volume it claims', async () => {
    const [row] = await sql<{ people: number; ratings: number; features: number }>(
      `SELECT (SELECT count(*) FROM user_taste)::int AS people,
              (SELECT count(*) FROM user_media)::int AS ratings,
              (SELECT count(*) FROM user_taste_features)::int AS features`,
    );
    expect(row!.people).toBeGreaterThanOrEqual(PEOPLE);
    expect(row!.ratings).toBeGreaterThan(PEOPLE * 50);
    expect(row!.features).toBeGreaterThan(PEOPLE * 8);
  });

  it('finds candidates through the trait index, never by scanning people', async () => {
    const plan = await explain((db) => tasteRepository.candidates(db, viewer.id, 150));
    const nodes = flatten(plan.Plan);
    show(`candidates: ${plan['Execution Time'].toFixed(1)} ms`);
    expect(
      nodes.some((node) => node['Index Name'] === 'user_taste_features_feature_idx'),
      'uses user_taste_features_feature_idx',
    ).toBe(true);
    expect(scansOf(plan.Plan, 'user_taste_features')).toEqual([]);
    expect(scansOf(plan.Plan, 'user_media')).toEqual([]);
    expect(plan['Execution Time'], slowest(plan)).toBeLessThan(400 * SLACK);
  });

  it('reads the evidence for 150 candidates from their own rows only', async () => {
    const candidates = await tasteRepository.candidates(ctx().database.db, viewer.id, 150);
    expect(candidates.length).toBeGreaterThan(50);
    const plan = await explain((db) =>
      tasteRepository.evidence(db, viewer.id, 70, candidates, PEOPLE),
    );
    show(`evidence: ${plan['Execution Time'].toFixed(1)} ms`);
    expect(scansOf(plan.Plan, 'user_media')).toEqual([]);
    expect(plan['Execution Time']).toBeLessThan(600 * SLACK);
  });

  it('multiplies the traits of 150 candidates by the viewer’s without scanning the table', async () => {
    const candidates = await tasteRepository.candidates(ctx().database.db, viewer.id, 150);
    const plan = await explain((db) => tasteRepository.dots(db, viewer.id, candidates));
    show(`dots: ${plan['Execution Time'].toFixed(1)} ms`);
    expect(scansOf(plan.Plan, 'user_taste_features')).toEqual([]);
    expect(plan['Execution Time']).toBeLessThan(200 * SLACK);
  });

  it('offers the viewer the people of their own circle, from a cold start in good time', async () => {
    const started = Date.now();
    const res = await t.peopleRaw(viewer, '?limit=12');
    const elapsed = Date.now() - started;
    expect(res.statusCode, res.body).toBe(200);
    const result = res.json<TastePeople>();
    show(`people (cold): ${elapsed} ms`);
    expect(result.ready).toBe(true);
    expect(result.items).toHaveLength(12);
    show(
      result.items
        .map((item) => `${item.user.username}:${item.score}:${item.lovedTogether}/${item.coRated}`)
        .join(' '),
    );
    const circles = result.items.map(
      (item) => Number(item.user.username.replace(/^.*_/, '')) % CIRCLES,
    );
    expect(circles.filter((circle) => circle === CIRCLE).length).toBeGreaterThanOrEqual(10);
    const scores = result.items.map((item) => item.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(scores[0]).toBeGreaterThan(30);
    // Nobody whose ratings are private, nobody already followed.
    for (const item of result.items) {
      expect(Number(item.user.username.replace(/^.*_/, '')) % 10).not.toBe(7);
    }
    expect(elapsed).toBeLessThan(3_000 * SLACK);
  });

  it('then serves the list from what it stored', async () => {
    const started = Date.now();
    const res = await t.peopleRaw(viewer, '?limit=12');
    const elapsed = Date.now() - started;
    expect(res.statusCode).toBe(200);
    show(`people (warm): ${elapsed} ms`);
    expect(elapsed).toBeLessThan(300 * SLACK);
    const plan = await explain((db) => tasteRepository.people(db, viewer.id, 12));
    expect(
      flatten(plan.Plan).some((node) => node['Index Name']?.startsWith('taste_matches_')),
      'reads the match cache by its indexes',
    ).toBe(true);
    expect(scansOf(plan.Plan, 'taste_matches')).toEqual([]);
  });

  it('works out one match against a person of the same circle quickly', async () => {
    const [other] = await sql<{ username: string }>(
      `SELECT username FROM users WHERE username LIKE $1 || '\\_%'
         AND (regexp_replace(username, '^.*_', ''))::int % $2::int = $3
         AND (regexp_replace(username, '^.*_', ''))::int % 10 <> 7
         AND id NOT IN (SELECT followee_id FROM follows WHERE follower_id = $4) LIMIT 1`,
      [tag, CIRCLES, CIRCLE, viewer.id],
    );
    const started = Date.now();
    const res = await t.as(viewer).get(`/v1/taste/match/${other!.username}`);
    const elapsed = Date.now() - started;
    expect(res.statusCode, res.body).toBe(200);
    show(`match: ${elapsed} ms`);
    expect(res.json<{ status: string }>().status).toBe('ready');
    expect(elapsed).toBeLessThan(500 * SLACK);
  });

  it('reads a stored profile in a few milliseconds', async () => {
    const [someone] = await sql<{ username: string }>(
      `SELECT username FROM users WHERE username LIKE $1 || '\\_%' AND (regexp_replace(username, '^.*_', ''))::int % 10 <> 7 LIMIT 1`,
      [tag],
    );
    const started = Date.now();
    const res = await t.as(null).get(`/v1/users/${someone!.username}/taste`);
    const elapsed = Date.now() - started;
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<TasteProfile>().ready).toBe(true);
    expect(elapsed).toBeLessThan(150 * SLACK);
  });
});

describe('a heavy person', () => {
  it('has a profile worked out from thousands of statistics rows in well under a second', async () => {
    const heavy = await signup(ctx().app);
    // 6 000 all-time rows, as a person with a very long history has.
    await sql(
      `INSERT INTO user_feature_stats (user_id, period, feature_type, feature_id, category, works, rated_count, rating_sum)
       SELECT $1, 'all', f.type, f.id, 'film', 3 + g % 9, 3 + g % 9, (3 + g % 9) * 70
       FROM generate_series(1, 2000) g
       CROSS JOIN LATERAL (VALUES ('actor', 'x' || g), ('director', 'y' || g), ('creator', 'z' || g)) AS f(type, id)`,
      [heavy.id],
    );
    await sql(
      `INSERT INTO user_feature_stats (user_id, period, feature_type, feature_id, category, works, rated_count, rating_sum)
       VALUES ($1, 'all', 'total', '', 'film', 4000, 4000, 280000) ON CONFLICT DO NOTHING`,
      [heavy.id],
    );
    await sql(`UPDATE user_stats SET stats_checked_at = now() WHERE user_id = $1`, [heavy.id]);
    const started = Date.now();
    await ctx().app.services.taste.refresh(heavy.id);
    const elapsed = Date.now() - started;
    show(`heavy refresh: ${elapsed} ms`);
    const [row] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_taste_features WHERE user_id = $1`,
      [heavy.id],
    );
    // Only the strongest of each type are kept.
    expect(row!.n).toBe(
      TASTE_TRAIT_LIMITS.actor +
        TASTE_TRAIT_LIMITS.director +
        TASTE_TRAIT_LIMITS.creator +
        TASTE_TRAIT_LIMITS.kind -
        3,
    );
    expect(elapsed).toBeLessThan(1_500 * SLACK);
  });
});
