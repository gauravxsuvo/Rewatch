import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/db/client';
import { discoveryRepository } from '../src/modules/discovery/repository';
import { mediaRepository } from '../src/modules/media/repository';
import { parseSearch } from '../src/modules/search/query';
import { searchRepository } from '../src/modules/search/repository';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { sqlFor } from './support/client';

/**
 * Search and Explore must cost what a page costs, not what the catalog holds: with
 * 60 000 works, 20 000 people, 25 000 members, 8 000 lists and 30 000 reviews, every read is served
 * by its index (full text, trigrams, scores) and finishes in milliseconds.
 */
const ctx = useTestApp();
const sql = sqlFor(ctx);

const WORKS = 60_000;
const PEOPLE = 20_000;
const USERS = 25_000;
const LISTS = 8_000;
const REVIEWS = 30_000;
/** Time budgets are for a developer's machine; a shared CI runner sets PERF_SLACK to allow for being slower. */
const BUDGET_MS = 250 * Number(process.env.PERF_SLACK ?? 1);

type PlanNode = {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  Plans?: PlanNode[];
};
const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];
const seqScans = (plan: { Plan: PlanNode }, table: string) =>
  flatten(plan.Plan).filter(
    (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === table,
  );
const usesIndex = (plan: { Plan: PlanNode }, pattern: RegExp) =>
  flatten(plan.Plan).some((node) => node['Index Name'] && pattern.test(node['Index Name']));

function tree(node: PlanNode & Record<string, unknown>, depth = 0): string[] {
  const detail = [
    node['Index Cond'],
    node['Filter'],
    node['Sort Key'],
    node['Hash Cond'],
    node['Join Filter'],
  ]
    .filter(Boolean)
    .map(String)
    .join(' | ');
  return [
    `${'  '.repeat(depth)}${node['Node Type']} ${node['Index Name'] ?? node['Relation Name'] ?? ''} rows=${node['Actual Rows']} loops=${node['Actual Loops']} ${detail}`,
    ...((node.Plans ?? []) as Array<PlanNode & Record<string, unknown>>).flatMap((child) =>
      tree(child, depth + 1),
    ),
  ];
}

function show(name: string, plan: { 'Execution Time': number; Plan: PlanNode }) {
  if (
    process.env.SHOW_PLANS === 'full' &&
    process.env.PLAN_NAME &&
    name.includes(process.env.PLAN_NAME)
  ) {
    console.log(
      [`${name}: ${plan['Execution Time'].toFixed(1)} ms`, ...tree(plan.Plan as never)].join(
        String.fromCharCode(10),
      ),
    );
    return;
  }
  if (!process.env.SHOW_PLANS) return;
  const reads = flatten(plan.Plan)
    .filter((node) => node['Relation Name'] || node['Index Name'])
    .map(
      (node) =>
        `  ${node['Node Type']} ${node['Index Name'] ?? node['Relation Name']}: ${node['Actual Rows']} rows × ${node['Actual Loops']}`,
    );
  console.log([`${name}: ${plan['Execution Time'].toFixed(1)} ms`, ...reads].join('\n'));
}

const dialect = new PgDialect();
type Plan = { 'Execution Time': number; Plan: PlanNode };

/** Runs a repository read under EXPLAIN ANALYZE (the last statement it issues) and returns the plan. */
async function explain(
  run: (db: DbExecutor) => Promise<unknown>,
  options: {
    avoidScans?: boolean;
    wordsSuffice?: boolean;
    /** What the credited-works lookup of a works search answers (it is not the statement being measured). */
    credited?: Array<{ media_id: string; weight: number }>;
  } = {},
): Promise<Plan> {
  let plan: Plan | undefined;
  // `avoidScans` stands in for a table too big for a sequential scan to win: the planner of a
  // 25 000-row table rightly scans it, and the question is whether the indexes can serve the query.
  const client = await ctx().database.pool.connect();
  try {
    await client.query('BEGIN');
    if (options.avoidScans) await client.query('SET LOCAL enable_seqscan = off');
    const capture = {
      execute: async (query: SQL) => {
        const { sql: text, params } = dialect.sqlToQuery(query);
        const result = await client.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${text}`, params);
        plan = result.rows[0]['QUERY PLAN'][0];
        // The lookup of credited works answers rows; the probe of the two-step match a count.
        if (text.includes('WITH who AS')) return { rows: options.credited ?? [], rowCount: 0 };
        return { rows: [{ n: options.wordsSuffice ? 1000 : 0 }], rowCount: 0 };
      },
    } as unknown as DbExecutor;
    await run(capture);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  return plan!;
}

let viewer: SignedUpUser;

beforeAll(async () => {
  viewer = await signup(ctx().app);
  // A fixed prefix (not the process id) so the queries below mean the same in every run. Seeded
  // members are 'p' + ten hex digits: unlike each other, as real usernames are.
  const tag = 'spv';
  const words = `the dark night knight rising river city lost last first second golden silver
    broken silent secret hidden wild young old blue red black white green summer winter spring
    autumn love war peace dream shadow light star moon sun sea mountain road home heart world
    time life death king queen ghost garden storm fire ice`;
  await sql(
    `CREATE TEMP TABLE w AS SELECT ordinality AS n, word FROM unnest(string_to_array(regexp_replace($1, '\\s+', ' ', 'g'), ' ')) WITH ORDINALITY AS t(word, ordinality)`,
    [words],
  );
  const [counted] = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM w`);
  const wordCount = counted!.n;
  // Works: three kinds, spread over 1950–2025, titles of two words and a number.
  await sql(
    `INSERT INTO media (kind, slug, title, release_year, release_date)
     SELECT (ARRAY['film','film','series','album'])[1 + g % 4], $1 || g,
            initcap(a.word) || ' ' || initcap(b.word) || ' ' || g,
            1950 + g % 76, make_date(1950 + g % 76, 1 + g % 12, 1 + g % 28)
     FROM generate_series(1, $2::int) g
     JOIN w a ON a.n = 1 + (g * 7) % $3::int
     JOIN w b ON b.n = 1 + (g * 13) % $3::int`,
    [tag, WORKS, wordCount],
  );
  // People, and who is credited on what: every album has an artist, every tenth film an actor,
  // and each album one track credited to the same artist (songs are searched by their artists too).
  await sql(
    `INSERT INTO people (kind, name, slug)
     SELECT 'person', initcap(a.word) || ' ' || initcap(b.word) || ' ' || g, 'pp' || g
     FROM generate_series(1, $1::int) g
     JOIN w a ON a.n = 1 + (g * 5) % $2::int
     JOIN w b ON b.n = 1 + (g * 17) % $2::int`,
    [PEOPLE, wordCount],
  );
  await sql(
    `INSERT INTO media (kind, slug, parent_id, position, title, release_year)
     SELECT 'track', m.slug || '-t', m.id, 1, initcap(a.word) || ' ' || initcap(b.word) || ' ' || m.rn, m.release_year
     FROM (SELECT id, slug, release_year, row_number() OVER (ORDER BY id) AS rn
           FROM media WHERE slug LIKE $1 || '%' AND kind = 'album') m
     JOIN w a ON a.n = 1 + (m.rn * 11) % $2::int
     JOIN w b ON b.n = 1 + (m.rn * 19) % $2::int`,
    [tag, wordCount],
  );
  await sql(
    `INSERT INTO media_credits (media_id, person_id, role, position, source)
     SELECT w.id, p.id, CASE WHEN w.kind = 'film' THEN 'cast' ELSE 'artist' END, 0, 'perf'
     FROM (SELECT id, kind, row_number() OVER (ORDER BY id) AS rn FROM media
           WHERE (slug LIKE $1 || '%' AND kind IN ('album', 'film')) OR (kind = 'track' AND slug LIKE $1 || '%')) w
     JOIN (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM people WHERE slug LIKE 'pp%') p
       ON p.rn = 1 + w.rn % $2::int
     WHERE w.kind <> 'film' OR w.rn % 10 = 0`,
    [tag, PEOPLE],
  );
  // What the filters read: a spread of languages (English most), age ratings (some works have none)
  // and lyrics markings, fixed per row so every run means the same.
  await sql(
    `UPDATE media SET
       original_language = (ARRAY['en','en','en','en','ja','ko','fr','es','hi','de'])[1 + abs(hashtext(id::text)) % 10],
       content_rating = CASE WHEN kind IN ('film', 'series')
         THEN (ARRAY['G','PG','PG-13','R','R','TV-MA','TV-14',NULL,NULL,NULL])[1 + abs(hashtext(id::text)) % 10] END,
       explicit = CASE WHEN kind IN ('album', 'track') THEN abs(hashtext(id::text)) % 3 = 0 END
     WHERE slug LIKE $1 || '%'`,
    [tag],
  );
  // Engagement for a fifth of them, drawn per row.
  await sql(
    `UPDATE media_stats s SET rating_count = r.n, rating_sum = r.n * (40 + r.avg),
        completed_count = r.n, backlog_count = r.n / 2, review_count = r.n / 5
     FROM (SELECT media_id, 1 + (random() * 30)::int AS n, (random() * 6)::int * 10 AS avg
           FROM media_stats WHERE random() < 0.2) r
     WHERE s.media_id = r.media_id`,
  );
  // Members.
  await sql(
    `INSERT INTO users (username, email)
     SELECT 'p' || substr(md5(g::text), 1, 10), 'p' || substr(md5(g::text), 1, 10) || '@example.test'
     FROM generate_series(1, $1::int) g`,
    [USERS],
  );
  await sql(
    `INSERT INTO user_profiles (user_id, display_name)
     SELECT u.id, initcap(a.word) || ' ' || initcap(b.word)
     FROM (SELECT id, row_number() OVER (ORDER BY username) AS rn FROM users WHERE username LIKE $1 || '%') u
     JOIN w a ON a.n = 1 + (u.rn * 3) % $2::int JOIN w b ON b.n = 1 + (u.rn * 5) % $2::int
     WHERE u.rn % 2 = 0`,
    ['p', wordCount],
  );
  await sql(
    `INSERT INTO user_stats (user_id, followers_count)
     SELECT id, (random() * 500)::int FROM users WHERE username LIKE $1 || '%' AND random() < 0.3
     ON CONFLICT (user_id) DO UPDATE SET followers_count = EXCLUDED.followers_count`,
    ['p'],
  );
  // Lists and their one item.
  await sql(
    `WITH owners AS (SELECT id, row_number() OVER (ORDER BY username) AS rn FROM users WHERE username LIKE $1 || '%')
     INSERT INTO lists (owner_id, slug, title, description, item_count, like_count)
     SELECT o.id, 'l' || s.i, initcap(a.word) || ' ' || initcap(b.word) || ' collection ' || s.i,
            'Films about ' || a.word || ' and ' || b.word, 1, (random() * 200)::int
     FROM generate_series(1, $2::int) AS s(i)
     JOIN owners o ON o.rn = s.i
     JOIN w a ON a.n = 1 + (s.i * 3) % $3::int JOIN w b ON b.n = 1 + (s.i * 11) % $3::int`,
    ['p', LISTS, wordCount],
  );
  await sql(
    `INSERT INTO list_items (list_id, media_id, position)
     SELECT l.id, m.id, 'a0'
     FROM (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM lists) l
     JOIN (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM media WHERE slug LIKE $1 || '%') m ON m.rn = l.rn`,
    [tag],
  );
  // Reviews: one per (author, work), a tenth with spoilers.
  await sql(
    `WITH authors AS (SELECT id, row_number() OVER (ORDER BY username) AS rn FROM users WHERE username LIKE $1 || '%' LIMIT 4000),
          pick AS (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM media WHERE slug LIKE $2 || '%' AND kind = 'film')
     INSERT INTO reviews (user_id, media_id, body, contains_spoilers, like_count, published_at)
     SELECT au.id, p.id,
            initcap(a.word) || ' and ' || b.word || ' make this one worth watching again, the ' || a.word || ' scenes especially.',
            s.i % 10 = 0, (random() * 50)::int, now() - (random() * 60) * interval '1 day'
     FROM generate_series(1, $3::int) AS s(i)
     JOIN authors au ON au.rn = 1 + s.i % 4000
     JOIN pick p ON p.rn = s.i
     JOIN w a ON a.n = 1 + (s.i * 3) % $4::int JOIN w b ON b.n = 1 + (s.i * 7) % $4::int`,
    ['p', tag, REVIEWS, wordCount],
  );
  // Events for trending and the friends shelf: logs over three weeks.
  await sql(
    `INSERT INTO diary_entries (user_id, media_id, consumed_on, created_at)
     SELECT au.id, m.id, current_date - (s.i % 25), now() - (s.i % 21) * interval '1 day'
     FROM generate_series(1, 120000) AS s(i)
     JOIN (SELECT id, row_number() OVER (ORDER BY username) AS rn FROM users WHERE username LIKE $1 || '%' LIMIT 20000) au ON au.rn = 1 + s.i % 20000
     JOIN (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM media WHERE slug LIKE $2 || '%') m ON m.rn = 1 + (s.i * 31) % $3::int`,
    ['p', tag, WORKS],
  );
  // The viewer follows 300 people who have been busy.
  await sql(
    `INSERT INTO follows (follower_id, followee_id, status)
     SELECT $1::uuid, id, 'accepted' FROM users WHERE username LIKE $2 || '%' ORDER BY username LIMIT 300`,
    [viewer.id, 'p'],
  );
  for (const table of [
    'media',
    'media_stats',
    'people',
    'media_credits',
    'users',
    'user_profiles',
    'user_stats',
    'lists',
    'list_items',
    'reviews',
    'diary_entries',
    'follows',
  ]) {
    await sql(`ANALYZE ${table}`);
  }
  await ctx().app.services.discovery.refreshScores();
  await sql(`ANALYZE media_stats`);
}, 600_000);

describe('search at volume', () => {
  it('has the volume it claims', async () => {
    const [row] = await sql<{ works: number; users: number; lists: number; reviews: number }>(
      `SELECT (SELECT count(*) FROM media)::int AS works, (SELECT count(*) FROM users)::int AS users,
              (SELECT count(*) FROM lists)::int AS lists, (SELECT count(*) FROM reviews)::int AS reviews`,
    );
    expect(row!.works).toBeGreaterThanOrEqual(WORKS);
    expect(row!.users).toBeGreaterThanOrEqual(USERS);
    expect(row!.lists).toBeGreaterThanOrEqual(LISTS * 0.9);
    expect(row!.reviews).toBeGreaterThanOrEqual(REVIEWS * 0.9);
  });

  for (const q of [
    's',
    '1',
    'the',
    'th',
    'dark kni',
    'darkk nigth',
    'golden river 1999',
    'Silent Moon 12345',
  ]) {
    it(`finds works for “${q}” from the indexes, by words alone or with typos`, async () => {
      const terms = parseSearch(q)!;
      for (const wordsSuffice of [true, false]) {
        const plan = await explain(
          (db) => searchRepository.works(db, terms, {}, { limit: 5, offset: 0 }),
          { wordsSuffice },
        );
        show(`works “${q}” ${wordsSuffice ? 'words' : 'typos'}`, plan);
        expect(plan['Execution Time'], q).toBeLessThan(BUDGET_MS);
      }
      // A prefix as common as “th” may rightly be read from the table; the index must be able to serve it.
      const forced = await explain(
        (db) => searchRepository.works(db, terms, {}, { limit: 5, offset: 0 }),
        { avoidScans: true, wordsSuffice: true },
      );
      if (q.length > 3) expect(usesIndex(forced, /media_search_vector_idx/), q).toBe(true);
    });
  }

  // Artists and cast and crew are one people table read two ways: by the music a person is
  // credited on, or by everything else. The credit probe must be an index probe per candidate.
  for (const q of ['s', 'the', 'th', 'dark kni', 'darkk nigth', 'silent moon 12']) {
    for (const scope of ['artists', 'crew'] as const) {
      it(`finds ${scope} for “${q}” from the indexes, by words alone or with typos`, async () => {
        const terms = parseSearch(q)!;
        for (const wordsSuffice of [true, false]) {
          const plan = await explain(
            (db) => searchRepository.people(db, terms, scope, { limit: 5, offset: 0 }),
            { wordsSuffice },
          );
          show(`${scope} “${q}” ${wordsSuffice ? 'words' : 'typos'}`, plan);
          expect(plan['Execution Time'], q).toBeLessThan(BUDGET_MS);
        }
        const forced = await explain(
          (db) => searchRepository.people(db, terms, scope, { limit: 5, offset: 0 }),
          { avoidScans: true, wordsSuffice: true },
        );
        if (q.length > 3) expect(usesIndex(forced, /people_search_vector_idx/), q).toBe(true);
      });
    }
  }

  // Songs are tracks, found by title and by the name of the artist credited on them.
  for (const q of ['s', 'the', 'dark kni', 'darkk nigth', 'silent moon 12']) {
    it(`finds songs for “${q}”: the credited works, then the titles`, async () => {
      const terms = parseSearch(q)!;
      const credit = await explain((db) => searchRepository.creditedWorks(db, terms, ['track']));
      show(`credited songs “${q}”`, credit);
      expect(credit['Execution Time'], q).toBeLessThan(BUDGET_MS);
      // The titles, with a full set of credited ids joined in (the busiest an artist search gets).
      const some = await sql<{ id: string }>(
        `SELECT id FROM media WHERE kind = 'track' ORDER BY id LIMIT 1000`,
      );
      const credited = some.map((row) => ({ media_id: row.id, weight: 1.2 }));
      for (const wordsSuffice of [true, false]) {
        const plan = await explain(
          (db) => searchRepository.works(db, terms, { kind: 'track' }, { limit: 5, offset: 0 }),
          { wordsSuffice, credited },
        );
        show(`songs “${q}” ${wordsSuffice ? 'words' : 'typos'}`, plan);
        expect(plan['Execution Time'], q).toBeLessThan(BUDGET_MS);
      }
    });
  }

  it('finds the songs of an artist by the name, end to end', async () => {
    const [sample] = await sql<{ name: string }>(
      `SELECT p.name FROM people p JOIN media_credits c ON c.person_id = p.id
       JOIN media m ON m.id = c.media_id AND m.kind = 'track'
       WHERE c.role = 'artist' ORDER BY p.id OFFSET 777 LIMIT 1`,
    );
    const started = Date.now();
    const page = await ctx().app.services.search.songs(null, sample!.name, { limit: 10 });
    const elapsed = Date.now() - started;
    if (process.env.SHOW_PLANS) console.log(`songs of “${sample!.name}”: ${elapsed} ms`);
    expect(page.items.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(BUDGET_MS * 2);
  });

  it('narrowed by language, age rating or lyrics it is as fast', async () => {
    for (const [name, filter] of [
      ['language', { language: 'ja' }],
      ['rating', { rated: ['r'] as const }],
      ['family', { rated: ['g', 'pg', 'pg13'] as const }],
      ['language and rating', { language: 'ko', rated: ['pg13'] as const }],
    ] as const) {
      for (const q of ['the', 'dark kni']) {
        const terms = parseSearch(q)!;
        for (const wordsSuffice of [true, false]) {
          const plan = await explain(
            (db) => searchRepository.works(db, terms, filter, { limit: 5, offset: 0 }),
            { wordsSuffice },
          );
          show(`works “${q}” by ${name} ${wordsSuffice ? 'words' : 'typos'}`, plan);
          expect(plan['Execution Time'], `${q} ${name}`).toBeLessThan(BUDGET_MS);
        }
      }
    }
    const terms = parseSearch('the')!;
    const songs = await explain(
      (db) =>
        searchRepository.works(
          db,
          terms,
          { kind: 'track', explicit: 'yes' },
          { limit: 5, offset: 0 },
        ),
      { wordsSuffice: true },
    );
    show('songs “the” explicit', songs);
    expect(songs['Execution Time']).toBeLessThan(BUDGET_MS);
  });

  it('narrowed to one kind or genre it is as fast', async () => {
    const terms = parseSearch('the dark')!;
    const plan = await explain((db) =>
      searchRepository.works(db, terms, { kind: 'film', genre: 'drama' }, { limit: 5, offset: 20 }),
    );
    show('works, film + genre, page 5', plan);
    expect(plan['Execution Time']).toBeLessThan(BUDGET_MS);
  });

  for (const label of [
    'one letter',
    'short',
    'prefix',
    'whole',
    'typo',
    'display name',
    'nobody',
  ]) {
    it(`finds members by a ${label} query from the indexes`, async () => {
      const [sample] = await sql<{ username: string }>(
        `SELECT username FROM users WHERE username LIKE 'p%' ORDER BY username OFFSET 1234 LIMIT 1`,
      );
      const name = sample!.username;
      const q = {
        // Every seeded username starts with 'p': the widest candidate set a prefix can name.
        'one letter': name.slice(0, 1),
        short: name.slice(0, 3),
        prefix: name.slice(0, 6),
        whole: name,
        typo: `${name.slice(0, 5)}${name[6] === 'a' ? 'b' : 'a'}${name.slice(7)}`,
        'display name': 'golden st',
        nobody: 'zzzzzzzz',
      }[label]!;
      const terms = parseSearch(q)!;
      const plan = await explain((db) =>
        searchRepository.members(db, terms, viewer.id, { limit: 5, offset: 0 }),
      );
      show(`members ${label} (“${q}”)`, plan);
      expect(plan['Execution Time'], q).toBeLessThan(BUDGET_MS);
      // And the indexes can serve the candidates when a scan would not be cheap.
      const forced = await explain(
        (db) => searchRepository.members(db, terms, viewer.id, { limit: 5, offset: 0 }),
        { avoidScans: true },
      );
      show(`members ${label} with scans avoided`, forced);
      // A single letter that starts every name rightly reads them all: the question there is time.
      if (label !== 'one letter') {
        if (label !== 'display name' && label !== 'nobody') {
          expect(usesIndex(forced, /users_username_(prefix|trgm)_idx/), q).toBe(true);
        }
        expect(usesIndex(forced, /user_profiles_display_name_(prefix|trgm)_idx/), q).toBe(true);
      }
      expect(forced['Execution Time'], q).toBeLessThan(BUDGET_MS);
    });
  }

  for (const q of ['g', 'golden', 'dark collection', 'fims about']) {
    it(`finds lists for “${q}” from the partial indexes`, async () => {
      const terms = parseSearch(q)!;
      for (const wordsSuffice of [true, false]) {
        const plan = await explain(
          (db) => searchRepository.lists(db, terms, viewer.id, { limit: 5, offset: 0 }),
          { wordsSuffice },
        );
        show(`lists “${q}” ${wordsSuffice ? 'words' : 'typos'}`, plan);
        expect(plan['Execution Time'], q).toBeLessThan(BUDGET_MS);
      }
    });
  }

  // (The words here are common by construction, every review holds a few of sixty, so the
  // planner may rightly read the table; the question is whether the index can serve a rarer word.)
  for (const q of ['worth watching', 'scenes', 'moon']) {
    it(`finds reviews for “${q}” from the full-text index`, async () => {
      const terms = parseSearch(q)!;
      const plan = await explain((db) =>
        searchRepository.reviews(db, terms, viewer.id, { limit: 5, offset: 0 }),
      );
      show(`reviews “${q}”`, plan);
      expect(plan['Execution Time'], q).toBeLessThan(BUDGET_MS);
      const forced = await explain(
        (db) => searchRepository.reviews(db, terms, viewer.id, { limit: 5, offset: 0 }),
        { avoidScans: true },
      );
      expect(usesIndex(forced, /reviews_search_vector_idx/), q).toBe(true);
    });
  }
});

describe('explore and browse at volume', () => {
  for (const [name, run] of [
    ['trending', (db: DbExecutor) => discoveryRepository.trending(db, undefined, 12)],
    ['popular', (db: DbExecutor) => discoveryRepository.popular(db, undefined, 12)],
    ['popular films', (db: DbExecutor) => discoveryRepository.popular(db, 'film', 12)],
    ['acclaimed', (db: DbExecutor) => discoveryRepository.acclaimed(db, undefined, 12)],
    ['hidden gems', (db: DbExecutor) => discoveryRepository.gems(db, undefined, 12)],
    ['new releases', (db: DbExecutor) => discoveryRepository.newReleases(db, undefined, 12)],
  ] as const) {
    it(`serves ${name} from the score indexes`, async () => {
      const plan = await explain(run);
      show(name, plan);
      expect(seqScans(plan, 'media_stats'), name).toEqual([]);
      expect(plan['Execution Time'], name).toBeLessThan(BUDGET_MS);
    });
  }

  it('serves popular lists and reviews', async () => {
    const lists = await explain((db) => discoveryRepository.popularLists(db, viewer.id, 12));
    show('popular lists', lists);
    expect(seqScans(lists, 'lists')).toEqual([]);
    expect(lists['Execution Time']).toBeLessThan(BUDGET_MS);
    const reviews = await explain((db) =>
      discoveryRepository.popularReviews(db, viewer.id, undefined, 12),
    );
    show('popular reviews', reviews);
    expect(reviews['Execution Time']).toBeLessThan(BUDGET_MS * 2);
  });

  it('serves what 300 followed people did lately by probing each person', async () => {
    const plan = await explain((db) =>
      discoveryRepository.friendsLately(db, viewer.id, undefined, 12),
    );
    show('friends lately', plan);
    expect(seqScans(plan, 'diary_entries')).toEqual([]);
    expect(seqScans(plan, 'user_media')).toEqual([]);
    expect(plan['Execution Time']).toBeLessThan(BUDGET_MS * 3);
  });

  const browses: Array<[string, Parameters<typeof mediaRepository.catalogPage>[1]]> = [
    ['newest', { sort: 'newest' }],
    ['newest in a decade', { sort: 'newest', decade: 1990 }],
    ['popular', { sort: 'popular' }],
    ['popular films of a decade', { sort: 'popular', kind: 'film', decade: 1980 }],
    ['top rated', { sort: 'rating' }],
    ['newest in one language', { sort: 'newest', language: 'ja' }],
    ['newest rated R', { sort: 'newest', rated: ['r'] }],
    ['popular for the family', { sort: 'popular', rated: ['g', 'pg', 'pg13'] }],
    ['newest explicit albums', { sort: 'newest', kind: 'album', explicit: 'yes' }],
    ['popular clean albums', { sort: 'popular', kind: 'album', explicit: 'no' }],
    [
      'popular films of one language and rating',
      { sort: 'popular', kind: 'film', language: 'ko', rated: ['pg13'] },
    ],
    ['top rated in one language', { sort: 'rating', language: 'fr' }],
  ];
  for (const [name, filter] of browses) {
    it(`browses ${name} a page at a time from the indexes`, async () => {
      const plan = await explain((db) => mediaRepository.catalogPage(db, filter, null, 30));
      show(`browse ${name}`, plan);
      expect(plan['Execution Time'], name).toBeLessThan(BUDGET_MS);
    });
  }

  it('lists the languages of the catalog quickly', async () => {
    const plan = await explain((db) => mediaRepository.languageList(db, undefined));
    show('languages', plan);
    expect(plan['Execution Time']).toBeLessThan(BUDGET_MS);
    const films = await explain((db) => mediaRepository.languageList(db, 'film'));
    expect(films['Execution Time']).toBeLessThan(BUDGET_MS);
  });

  it('recomputes every score for the whole catalog in a few seconds', async () => {
    const started = Date.now();
    await ctx().app.services.discovery.refreshScores();
    const elapsed = Date.now() - started;
    if (process.env.SHOW_PLANS) console.log(`refreshScores (no change): ${elapsed} ms`);
    expect(elapsed).toBeLessThan(10_000);

    await sql(
      `UPDATE media_stats SET rating_count = rating_count + 1, rating_sum = rating_sum + 80 WHERE media_id IN (SELECT media_id FROM media_stats LIMIT 20000)`,
    );
    const changedStart = Date.now();
    const result = await ctx().app.services.discovery.refreshScores();
    if (process.env.SHOW_PLANS) {
      console.log(
        `refreshScores (${result.scores} scores, ${result.trending} trending): ${Date.now() - changedStart} ms`,
      );
    }
    expect(result.scores).toBeGreaterThanOrEqual(20_000);
    expect(Date.now() - changedStart).toBeLessThan(15_000);
  });
});
