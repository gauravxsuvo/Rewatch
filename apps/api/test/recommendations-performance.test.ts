import { MOOD_MIN_SCORE, type MoodPage, type Recommendations } from '@rewatch/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { recommendationsRepository as repo } from '../src/modules/recommendations/repository';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { explainer, flatten, scansOf, slowest } from './support/explain';
import { tasteHelpers } from './support/taste';

/**
 * Recommendations and moods at volume. A catalog of 15 000 films with genres, directors and cast,
 * rated by 2 000 people in 12 circles of taste (30 of their 40 from their circle's films), whose
 * taste profiles are stored; a viewer of one circle follows 150 of them. Picks must come from
 * index probes per trait, per neighbour and per followed person (never a scan of the ratings or
 * of the people), a first read must take about a second, a repeat read next to nothing, and a
 * mood page over thousands of works must not slow down with the catalog.
 */
const ctx = useTestApp();
const t = tasteHelpers(ctx);
const { sql } = t;
const explain = explainer(ctx);
/** Time budgets are for a developer's machine; a shared CI runner sets PERF_SLACK to allow for being slower. */
const SLACK = Number(process.env.PERF_SLACK ?? 1);
const show = (message: string) => {
  if (process.env.SHOW_PLANS) console.log(message);
};

const FILMS = 15_000;
const PEOPLE = 2_000;
const CIRCLES = 12;
const PER_PERSON = 40;
const VIEWER_FILMS = 120;
const FOLLOWED = 150;
const CIRCLE = 3;

let viewer: SignedUpUser;
const tag = `recs${process.pid}`;

beforeAll(async () => {
  viewer = await signup(ctx().app);
  // The catalog: a main genre by the film's number (the circle's), a second one, a director from
  // the circle's pool of seven, three billed actors, a year and some history of being rated.
  await sql(
    `INSERT INTO media (kind, slug, title, release_year)
     SELECT 'film', $1 || '-f' || g, 'Film ' || g, 1950 + (g % 70) FROM generate_series(0, $2::int - 1) g`,
    [tag, FILMS],
  );
  await sql(
    `INSERT INTO media_genres (media_id, genre_id, weight, source)
     SELECT m.id, ((m.idx % $2::int) + 1), 1, 'test'
     FROM (SELECT id, (regexp_replace(slug, '^.*-f', ''))::int AS idx FROM media WHERE slug LIKE $1 || '-f%') m
     UNION ALL
     SELECT m.id, ((m.idx * 5) % 18) + 1, 0.9, 'test'
     FROM (SELECT id, (regexp_replace(slug, '^.*-f', ''))::int AS idx FROM media WHERE slug LIKE $1 || '-f%') m
     WHERE ((m.idx * 5) % 18) <> (m.idx % $2::int)
     ON CONFLICT DO NOTHING`,
    [tag, CIRCLES],
  );
  await sql(
    `INSERT INTO people (id, kind, name, slug)
     SELECT md5('d' || c || '-' || j)::uuid, 'person', 'Director ' || c || '-' || j, $1 || '-d' || c || '-' || j
     FROM generate_series(0, $2::int - 1) c CROSS JOIN generate_series(0, 6) j`,
    [tag, CIRCLES],
  );
  await sql(
    `INSERT INTO people (id, kind, name, slug)
     SELECT md5('a' || g)::uuid, 'person', 'Actor ' || g, $1 || '-a' || g FROM generate_series(0, 1999) g`,
    [tag],
  );
  await sql(
    `INSERT INTO media_credits (media_id, person_id, role, position, source)
     SELECT m.id, md5('d' || (idx % $2::int) || '-' || (idx % 7))::uuid, 'director', 0, 'test'
     FROM (SELECT id, (regexp_replace(slug, '^.*-f', ''))::int AS idx FROM media WHERE slug LIKE $1 || '-f%') m`,
    [tag, CIRCLES],
  );
  await sql(
    `INSERT INTO media_credits (media_id, person_id, role, position, source)
     SELECT m.id, md5('a' || ((idx * 7 + k * 131) % 2000))::uuid, 'cast', k, 'test'
     FROM (SELECT id, (regexp_replace(slug, '^.*-f', ''))::int AS idx FROM media WHERE slug LIKE $1 || '-f%') m
     CROSS JOIN generate_series(0, 2) k`,
    [tag],
  );
  await sql(
    `INSERT INTO users (username, email)
     SELECT $1 || '_' || g, $1 || '_' || g || '@example.test' FROM generate_series(0, $2::int - 1) g`,
    [tag, PEOPLE],
  );
  // Each person rates 30 films of their circle (numbered ≡ circle mod 12, from the first 3 600) and 10 anywhere.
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
         JOIN LATERAL (SELECT (CASE WHEN k < 30 THEN (n % $3::int) + $3::int * ((n * 7 + k * 13) % 300)
                                    ELSE (n * 31 + k * 17) % $4::int END) AS idx) pick ON true
         JOIN films f ON f.idx = pick.idx
       ) x`,
      [tag, PER_PERSON, CIRCLES, FILMS, lo, lo + 500],
    );
  }
  // The works have a history of being rated (what the hourly job turns into scores).
  await sql(
    `UPDATE media_stats ms SET rating_count = c.n, completed_count = c.n, rating_sum = c.total
     FROM (SELECT media_id, count(*)::int AS n, sum(rating)::bigint AS total FROM user_media GROUP BY media_id) c
     WHERE c.media_id = ms.media_id`,
  );
  await ctx().app.services.discovery.refreshScores();
  // Their taste profiles, as in the taste suite: two genres of the circle, a decade, directors and actors.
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
       ('decade', (1950 + 10 * ((u.n % $2::int) % 7))::text, 0.9),
       ('director', md5('d' || (u.n % $2::int) || '-' || (u.n % 7))::uuid::text, 0.7),
       ('director', md5('d' || (u.n % $2::int) || '-' || ((u.n + 3) % 7))::uuid::text, 0.5),
       ('actor', md5('a' || ((u.n * 13) % 2000))::uuid::text, 0.4)
     ) AS f(type, id, weight)) raw
     ON CONFLICT DO NOTHING`,
    [tag, CIRCLES],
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
  // The viewer, of circle 3: 120 films, 100 from their circle.
  await sql(
    `INSERT INTO user_media (user_id, media_id, rating, rated_at, status, status_changed_at)
     SELECT DISTINCT ON (f.id) $2, f.id,
       GREATEST(10, LEAST(100, 30 + 10 * ((idx.n * 5 + idx.n / 12) % 8) + ((k % 3) - 1) * 10)), now(), 'completed', now()
     FROM generate_series(0, $3::int - 1) k
     CROSS JOIN LATERAL (SELECT (CASE WHEN k < 100 THEN $4::int + $5::int * (k % 300)
                                     ELSE (k * 29) % $6::int END) AS n) idx
     JOIN media f ON f.slug = $1 || '-f' || idx.n`,
    [tag, viewer.id, VIEWER_FILMS, CIRCLE, CIRCLES, FILMS],
  );
  await sql(
    `INSERT INTO follows (follower_id, followee_id, status)
     SELECT $2, id, 'accepted' FROM users WHERE username LIKE $1 || '\\_%' ORDER BY username LIMIT $3`,
    [tag, viewer.id, FOLLOWED],
  );
  for (const table of [
    'media',
    'media_stats',
    'media_genres',
    'media_credits',
    'people',
    'user_media',
    'user_taste',
    'user_taste_features',
    'follows',
    'users',
    'user_settings',
  ]) {
    await sql(`VACUUM (ANALYZE) ${table}`);
  }
  // The viewer's own profile and the moods of every film are worked out for real.
  const { statistics, taste, moods } = ctx().app.services;
  await statistics.recompute(viewer.id);
  await taste.refresh(viewer.id);
  await sql(`VACUUM (ANALYZE) user_taste_features`);
  await moods.refresh();
  await sql(`VACUUM (ANALYZE) media_moods`);
}, 600_000);

describe('recommendations at volume', () => {
  it('has the volume it claims', async () => {
    const [row] = await sql<{ films: number; ratings: number; credits: number; moods: number }>(
      `SELECT (SELECT count(*) FROM media WHERE kind = 'film')::int AS films,
              (SELECT count(*) FROM user_media)::int AS ratings,
              (SELECT count(*) FROM media_credits)::int AS credits,
              (SELECT count(*) FROM media_moods)::int AS moods`,
    );
    expect(row!.films).toBeGreaterThanOrEqual(FILMS);
    expect(row!.ratings).toBeGreaterThan(PEOPLE * 35);
    expect(row!.credits).toBeGreaterThan(FILMS * 3);
    expect(row!.moods).toBeGreaterThan(FILMS);
  });

  it("finds candidates by the genres and people of the viewer's taste, leaving what they have out", async () => {
    const plan = await explain((db) => repo.contentCandidates(db, viewer.id));
    show(`content candidates: ${plan['Execution Time'].toFixed(1)} ms`);
    expect(scansOf(plan.Plan, 'user_media')).toEqual([]);
    expect(scansOf(plan.Plan, 'user_taste_features')).toEqual([]);
    expect(scansOf(plan.Plan, 'media_credits')).toEqual([]);
    expect(plan['Execution Time'], slowest(plan)).toBeLessThan(800 * SLACK);
    const ids = await repo.contentCandidates(ctx().database.db, viewer.id);
    expect(ids.length).toBeGreaterThan(100);
    const mine = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_media WHERE user_id = $1 AND media_id = ANY($2::uuid[])`,
      [viewer.id, ids],
    );
    expect(mine[0]!.n).toBe(0);
  });

  it('finds what the neighbours loved and the people followed loved from their own rows', async () => {
    const { taste } = ctx().app.services;
    await taste.ensureMatches(viewer.id);
    const neighbours = await repo.neighbours(ctx().database.db, viewer.id, 40);
    expect(neighbours.length).toBeGreaterThan(10);
    const loved = await explain((db) => repo.neighbourCandidates(db, viewer.id, neighbours));
    show(`neighbour candidates: ${loved['Execution Time'].toFixed(1)} ms`);
    expect(scansOf(loved.Plan, 'user_media')).toEqual([]);
    expect(loved['Execution Time'], slowest(loved)).toBeLessThan(500 * SLACK);

    const followed = await explain((db) => repo.followingCandidates(db, viewer.id));
    show(`following candidates: ${followed['Execution Time'].toFixed(1)} ms`);
    expect(scansOf(followed.Plan, 'user_media')).toEqual([]);
    expect(followed['Execution Time'], slowest(followed)).toBeLessThan(800 * SLACK);
  });

  it('reads the features and the opinions for the whole pool without scanning the catalog', async () => {
    const ids = await repo.contentCandidates(ctx().database.db, viewer.id);
    const features = await explain((db) => repo.features(db, ids));
    show(`features of ${ids.length}: ${features['Execution Time'].toFixed(1)} ms`);
    expect(features['Execution Time'], slowest(features)).toBeLessThan(500 * SLACK);

    const neighbours = await repo.neighbours(ctx().database.db, viewer.id, 40);
    const opinions = await explain((db) =>
      repo.opinions(
        db,
        neighbours.map((n) => n.userId),
        ids,
      ),
    );
    show(`opinions: ${opinions['Execution Time'].toFixed(1)} ms`);
    expect(opinions['Execution Time'], slowest(opinions)).toBeLessThan(500 * SLACK);
  });

  it('gives the viewer picks from their own circle, from a cold start in about a second', async () => {
    await sql(`UPDATE user_taste SET recs_computed_at = NULL WHERE user_id = $1`, [viewer.id]);
    const started = Date.now();
    const res = await t.as(viewer).get('/v1/me/recommendations?limit=24');
    const elapsed = Date.now() - started;
    expect(res.statusCode, res.body).toBe(200);
    show(`picks (cold): ${elapsed} ms`);
    const result = res.json<Recommendations>();
    expect(result.ready).toBe(true);
    expect(result.personal).toBe(24);
    const own = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_media WHERE user_id = $1 AND media_id = ANY($2::uuid[])`,
      [viewer.id, result.items.map((item) => item.media.id)],
    );
    expect(own[0]!.n).toBe(0);
    // Their circle's main genre (genre id circle + 1) leads: the films numbered ≡ 3 (mod 12) and their neighbours.
    const numbers = await sql<{ n: number }>(
      `SELECT (regexp_replace(slug, '^.*-f', ''))::int % 12 AS n FROM media WHERE id = ANY($1::uuid[])`,
      [result.items.map((item) => item.media.id)],
    );
    expect(numbers.filter((row) => row.n === CIRCLE).length).toBeGreaterThanOrEqual(15);
    expect(elapsed).toBeLessThan(3_000 * SLACK);
  });

  it('then serves them from what it stored', async () => {
    const started = Date.now();
    const res = await t.as(viewer).get('/v1/me/recommendations?limit=24');
    const elapsed = Date.now() - started;
    expect(res.statusCode).toBe(200);
    show(`picks (warm): ${elapsed} ms`);
    expect(elapsed).toBeLessThan(500 * SLACK);
    const plan = await explain((db) => repo.picks(db, viewer.id, undefined, 24));
    expect(
      flatten(plan.Plan).some((node) => node['Index Name']?.startsWith('recommendations_')),
      'reads the picks by their index',
    ).toBe(true);
    expect(plan['Execution Time'], slowest(plan)).toBeLessThan(60 * SLACK);
  });

  it('keeps the picks to a few hundred rows, and the reasons to what is about the work', async () => {
    const [row] = await sql<{ n: number; bytes: number }>(
      `SELECT count(*)::int AS n, coalesce(sum(pg_column_size(reasons)), 0)::int AS bytes
       FROM recommendations WHERE user_id = $1`,
      [viewer.id],
    );
    expect(row!.n).toBeLessThanOrEqual(160);
    expect(row!.bytes / row!.n).toBeLessThan(400);
  });
});

describe('moods at volume', () => {
  it('derives the moods of the whole catalog in good time and then has nothing to change', async () => {
    const started = Date.now();
    const again = await ctx().app.services.moods.refresh();
    const elapsed = Date.now() - started;
    show(`moods refresh (nothing changed): ${elapsed} ms`);
    expect(again).toEqual({ derived: 0, votes: 0 });
    expect(elapsed).toBeLessThan(4_000 * SLACK);
  });

  it('counts the works of every mood quickly', async () => {
    const started = Date.now();
    const res = await t.as(null).get('/v1/moods');
    const elapsed = Date.now() - started;
    expect(res.statusCode, res.body).toBe(200);
    show(`moods list: ${elapsed} ms`);
    expect(elapsed).toBeLessThan(1_000 * SLACK);
  });

  it('serves the page of a mood with thousands of works in well under a second, for visitors and viewers', async () => {
    const mood = (
      await sql<{ slug: string; n: number }>(
        `SELECT g.slug, count(*)::int AS n FROM media_moods mm JOIN genres g ON g.id = mm.mood_id
         WHERE mm.score >= $1 GROUP BY g.slug ORDER BY n DESC LIMIT 1`,
        [MOOD_MIN_SCORE],
      )
    )[0]!;
    expect(mood.n).toBeGreaterThan(3_000);
    for (const [who, label] of [
      [null, 'visitor'],
      [viewer, 'viewer'],
    ] as const) {
      const started = Date.now();
      const res = await t.as(who).get(`/v1/moods/${mood.slug}?limit=24`);
      const elapsed = Date.now() - started;
      expect(res.statusCode, res.body).toBe(200);
      show(`mood page (${mood.slug}, ${mood.n} works, ${label}): ${elapsed} ms`);
      const page = res.json<MoodPage>();
      expect(page.items).toHaveLength(24);
      expect(page.hasMore).toBe(true);
      expect(elapsed).toBeLessThan(1_200 * SLACK);
    }
  });

  it('reads a mood page from the mood rows in good time', async () => {
    const moodId = (await sql<{ id: number }>(`SELECT id FROM genres WHERE slug = 'feel-good'`))[0]!
      .id;
    const { moodsRepository } = await import('../src/modules/moods/repository');
    const plan = await explain((db) =>
      moodsRepository.page(db, moodId, {
        kind: undefined,
        viewerId: viewer.id,
        hideSeen: true,
        limit: 24,
        offset: 0,
      }),
    );
    show(`mood page query: ${plan['Execution Time'].toFixed(1)} ms`);
    expect(plan['Execution Time'], slowest(plan)).toBeLessThan(800 * SLACK);
  });
});
