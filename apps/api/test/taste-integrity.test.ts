import { TASTE_COMPONENTS } from '@rewatch/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import type { InlineJobQueue } from '../src/jobs/inline';
import { JobName } from '../src/jobs/types';
import { scoreMatch } from '../src/modules/taste/algorithm';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { tasteHelpers } from './support/taste';
import { createWorld, evidenceBetween, person, type Seen, type World } from './support/taste-world';

const ctx = useTestApp();
const t = tasteHelpers(ctx);
const { as, sql } = t;

/** A small mulberry32, so a failing sequence can be replayed from its seed. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = state;
    n = Math.imul(n ^ (n >>> 15), n | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

// ── the database against the obvious implementation ──────────────────────────

describe('evidence from the database equals the slow, obvious way', () => {
  const names = ['ann', 'ben', 'cat', 'dev', 'eli', 'fay'];
  const users = new Map<string, SignedUpUser>();
  let world: World;
  const films: string[] = [];

  /** Who saw what: a rating (with or without marking it watched), a like, or just watched. */
  const script: Record<string, Record<number, Seen>> = {
    ann: {
      0: { rating: 100, completed: true },
      1: { rating: 90, completed: true, liked: true },
      2: { rating: 80, completed: true },
      3: { rating: 40, completed: true },
      4: { rating: 100 },
      5: { liked: true },
      6: { completed: true },
      7: { rating: 20, completed: true },
    },
    ben: {
      0: { rating: 90, completed: true },
      1: { rating: 100, completed: true },
      2: { rating: 30, completed: true },
      3: { rating: 40, completed: true, liked: true },
      4: { rating: 80 },
      5: { rating: 100, completed: true },
      8: { rating: 70, completed: true },
      9: { completed: true },
    },
    cat: {
      0: { rating: 30, completed: true },
      1: { rating: 10, completed: true },
      2: { rating: 100, completed: true },
      3: { rating: 90, completed: true },
      4: { rating: 20 },
      7: { rating: 90, completed: true },
      9: { liked: true },
    },
    dev: {
      0: { rating: 100, completed: true },
      1: { rating: 100, completed: true },
      2: { rating: 100, completed: true },
      3: { rating: 100, completed: true },
      4: { rating: 100, completed: true },
      5: { rating: 100, completed: true },
    },
    eli: {
      0: { rating: 80, completed: true },
      1: { rating: 80, completed: true },
      2: { rating: 80, completed: true },
      3: { rating: 80, completed: true },
      4: { rating: 80, completed: true },
      6: { rating: 80, completed: true },
    },
    fay: {
      6: { rating: 70, completed: true },
      7: { rating: 60, completed: true },
      8: { rating: 90, completed: true },
      9: { rating: 20, completed: true },
      10: { rating: 100, completed: true },
      11: { rating: 80, completed: true, liked: true },
    },
  };

  beforeAll(async () => {
    for (let index = 0; index < 12; index += 1) {
      films.push(await t.film({ genres: [index % 2 ? 'comedy' : 'drama'], year: 2000 + index }));
    }
    world = createWorld(
      films.map((id, index) => ({
        id,
        category: 'film' as const,
        genres: [index % 2 ? 'comedy' : 'drama'],
        decade: 2000,
      })),
    );
    for (const name of names) {
      const user = await signup(ctx().app);
      users.set(name, user);
      const seen: Record<string, Seen> = {};
      for (const [index, entry] of Object.entries(script[name]!)) {
        const id = films[Number(index)]!;
        seen[id] = entry;
        const body: Record<string, unknown> = {};
        if (entry.completed) body.status = 'completed';
        if (entry.rating !== undefined) body.rating = entry.rating;
        if (entry.liked) body.liked = true;
        await t.track(user, id, body);
      }
      person(world, name, seen);
    }
    await t.settle();
  });

  it('has exactly the people of the scenario, so the rarity of a title is comparable', async () => {
    const [row] = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM user_taste`);
    expect(row!.n).toBe(names.length);
  });

  it('agrees on every pair: titles rated together, favourites together, and both parts of the score', async () => {
    let compared = 0;
    for (const a of names) {
      for (const b of names) {
        if (a === b) continue;
        const match = await t.matchOf(users.get(a)!, users.get(b)!);
        if (match.status !== 'ready') continue;
        const expected = scoreMatch(evidenceBetween(world, a, b));
        const evidence = evidenceBetween(world, a, b);
        expect(match.coRated, `${a}→${b} co-rated`).toBe(evidence.ratings.n);
        expect(match.lovedTogether, `${a}→${b} loved together`).toBe(evidence.loves.countBoth);
        for (const key of ['ratings', 'loves'] as const) {
          const value = expected.parts[key].value;
          const got = match.components.find((part) => part.key === key)!;
          expect(got.value, `${a}→${b} ${key}`).toBe(
            value === null ? null : Math.round(value * 100),
          );
          expect(got.confidence, `${a}→${b} ${key} confidence`).toBeCloseTo(
            Math.round(expected.parts[key].confidence * 100) / 100,
            2,
          );
        }
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThanOrEqual(24);
  });

  it('is symmetric on every pair and stays within 0 to 100', async () => {
    for (const a of names) {
      for (const b of names) {
        if (a >= b) continue;
        const forward = await t.matchOf(users.get(a)!, users.get(b)!);
        const backward = await t.matchOf(users.get(b)!, users.get(a)!);
        expect(forward.score, `${a}/${b}`).toBe(backward.score);
        expect(forward.coRated).toBe(backward.coRated);
        expect(forward.lovedTogether).toBe(backward.lovedTogether);
        expect(forward.score).toBeGreaterThanOrEqual(0);
        expect(forward.score).toBeLessThanOrEqual(100);
        for (const part of forward.components) {
          const other = backward.components.find((entry) => entry.key === part.key)!;
          expect(part.value).toBe(other.value);
        }
      }
    }
  });

  it('keeps the parts in the documented order', async () => {
    const match = await t.matchOf(users.get('ann')!, users.get('dev')!);
    expect(match.components.map((part) => part.key)).toEqual([...TASTE_COMPONENTS]);
  });
});

// ── the profile always equals a fresh work-out ───────────────────────────────

describe('a profile follows its statistics', () => {
  it('equals a fresh work-out after every step of random sequences', async () => {
    const films: string[] = [];
    for (let index = 0; index < 10; index += 1) {
      films.push(
        await t.film({
          genres: index % 3 === 0 ? ['horror'] : index % 3 === 1 ? ['drama', 'crime'] : ['comedy'],
          year: 1980 + index * 4,
        }),
      );
    }
    const { taste, statistics } = ctx().app.services;
    const worked = new Set<number>();
    for (const seed of [11, 23, 37, 41, 59]) {
      const next = random(seed);
      const user = await signup(ctx().app);
      const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
      for (let step = 0; step < 30; step += 1) {
        const film = pick(films);
        const operation = Math.floor(next() * 7);
        let res;
        if (operation === 0)
          res = await as(user).put(`/v1/me/media/${film}`, { rating: pick([10, 40, 70, 100]) });
        else if (operation === 1)
          res = await as(user).put(`/v1/me/media/${film}`, { status: 'completed' });
        else if (operation === 2)
          res = await as(user).put(`/v1/me/media/${film}`, { rating: null });
        else if (operation === 3)
          res = await as(user).put(`/v1/me/media/${film}`, { liked: next() < 0.5 });
        else if (operation === 4) res = await as(user).post('/v1/me/diary', { mediaId: film });
        else if (operation === 5)
          res = await as(user).put(`/v1/me/media/${film}`, { status: null });
        else res = await as(user).post('/v1/me/backlog', { mediaId: film });
        expect(
          res.statusCode,
          `seed ${seed} step ${step} op ${operation}: ${res.body}`,
        ).toBeLessThan(500);
        if (res.statusCode < 300) worked.add(operation);

        // Anything that changed the statistics leaves the profile out of date; reading mends it.
        const [state] = await sql<{ stale: boolean }>(
          `SELECT (s.stats_changed_at IS NOT NULL
                   AND (t.computed_at IS NULL OR t.computed_at < s.stats_changed_at)) AS stale
           FROM user_stats s LEFT JOIN user_taste t ON t.user_id = s.user_id WHERE s.user_id = $1`,
          [user.id],
        );
        const statsAreExact = (await statistics.verify(user.id)) === 0;
        expect(statsAreExact, `seed ${seed} step ${step}: statistics`).toBe(true);
        await taste.ensureFresh(user.id);
        expect(
          await taste.verify(user.id),
          `seed ${seed} step ${step}: profile (was stale: ${state?.stale})`,
        ).toBe(0);
      }
    }
    // Every kind of operation really ran (a wrong address would only ever answer 404).
    expect([...worked].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('is rebuilt after statistics were repaired', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 6; index += 1)
      await t.rate(user, await t.film({ genres: ['crime'] }), 90);
    const { taste, statistics } = ctx().app.services;
    await taste.ensureFresh(user.id);
    expect(await taste.verify(user.id)).toBe(0);

    // Drift in the statistics rows (what the nightly job exists to repair)…
    await sql(
      `UPDATE user_feature_stats SET works = works + 3 WHERE user_id = $1 AND period = 'all' AND feature_type = 'genre'`,
      [user.id],
    );
    const repaired = await statistics.recompute(user.id);
    expect(repaired.wrong).toBeGreaterThan(0);
    // …and the profile built on them is brought up to date by what repaired them.
    await taste.ensureFresh(user.id);
    expect(await taste.verify(user.id)).toBe(0);
    const profile = await t.profileOf(null, user);
    expect(profile.traits.genres[0]!.works).toBe(6);
  });

  it('survives a burst of writes and reads at once', async () => {
    const user = await signup(ctx().app);
    const films: string[] = [];
    for (let index = 0; index < 8; index += 1) films.push(await t.film({ genres: ['mystery'] }));
    const writes = films.map((id) =>
      as(user).put(`/v1/me/media/${id}`, { rating: 80, status: 'completed' }),
    );
    const reads = Array.from({ length: 6 }, () => t.profileRaw(null, user));
    const responses = await Promise.all([...writes, ...reads]);
    for (const res of responses) expect(res.statusCode, res.body).toBe(200);
    await ctx().app.services.taste.ensureFresh(user.id);
    expect(await ctx().app.services.taste.verify(user.id)).toBe(0);
    expect((await t.profileOf(null, user)).titles).toBe(8);
  });
});

// ── rarity and the jobs ──────────────────────────────────────────────────────

describe('what is rare marks a person more', () => {
  it('lifts a genre few people have above one everybody has, once the nightly job has counted', async () => {
    const crowd: SignedUpUser[] = [];
    for (let index = 0; index < 6; index += 1) {
      const user = await signup(ctx().app);
      for (let n = 0; n < 5; n += 1) await t.rate(user, await t.film({ genres: ['family'] }), 70);
      crowd.push(user);
    }
    const subject = await signup(ctx().app);
    for (let n = 0; n < 4; n += 1) await t.rate(subject, await t.film({ genres: ['family'] }), 80);
    for (let n = 0; n < 4; n += 1) await t.rate(subject, await t.film({ genres: ['western'] }), 80);
    await t.settle();

    const { taste } = ctx().app.services;
    const counted = await taste.maintain();
    expect(counted.traits).toBeGreaterThan(0);
    const [row] = await sql<{ people: number }>(
      `SELECT d.people FROM taste_feature_df d JOIN genres g ON g.id::text = d.feature_id
       WHERE d.feature_type = 'genre' AND g.slug = 'family'`,
    );
    expect(row!.people).toBe(crowd.length + 1);

    await taste.refresh(subject.id);
    const genres = (await t.profileOf(null, subject)).traits.genres;
    expect(genres[0]).toMatchObject({ label: 'Western', strength: 100, works: 4 });
    const family = genres.find((trait) => trait.label === 'Family')!;
    expect(family.works).toBe(4);
    expect(family.strength).toBeLessThan(100);
  });
});

describe('the jobs', () => {
  it('are scheduled, have handlers and run through the queue', async () => {
    const user = await signup(ctx().app);
    for (let n = 0; n < 6; n += 1) await t.rate(user, await t.film({ genres: ['war'] }), 80);
    const queue: InlineJobQueue = ctx().jobs;
    await queue.send(JobName.TasteRefresh, {});
    await queue.send(JobName.TasteMaintain, {});
    await queue.drain();
    const [row] = await sql<{ titles: number }>(
      `SELECT titles FROM user_taste WHERE user_id = $1`,
      [user.id],
    );
    expect(row!.titles).toBe(6);
  });

  it('refresh brings up to date only who is due, oldest change first, within the limit', async () => {
    const people: SignedUpUser[] = [];
    for (let index = 0; index < 3; index += 1) {
      const user = await signup(ctx().app);
      for (let n = 0; n < 5; n += 1) await t.rate(user, await t.film(), 80);
      people.push(user);
    }
    const { taste } = ctx().app.services;
    const first = await taste.refreshDue({ limit: 2 });
    expect(first.refreshed).toBe(2);
    const rest = await taste.refreshDue({ limit: 100 });
    expect(rest.refreshed).toBeGreaterThanOrEqual(1);
    const again = await taste.refreshDue({ limit: 100 });
    expect(again.refreshed).toBe(0);
    for (const user of people) expect(await taste.verify(user.id)).toBe(0);
  });

  it('maintenance re-checks the oldest profiles and drops old match caches only', async () => {
    const a = await signup(ctx().app);
    const b = await signup(ctx().app);
    const [low, high] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    await sql(
      `INSERT INTO taste_matches (user_a, user_b, score, confidence, co_rated, loved_together, computed_at)
       VALUES ($1, $2, 50, 0.5, 0, 0, now() - interval '40 days')`,
      [low, high],
    );
    const c = await signup(ctx().app);
    const [lowC, highC] = a.id < c.id ? [a.id, c.id] : [c.id, a.id];
    await sql(
      `INSERT INTO taste_matches (user_a, user_b, score, confidence, co_rated, loved_together)
       VALUES ($1, $2, 60, 0.5, 0, 0)`,
      [lowC, highC],
    );
    const result = await ctx().app.services.taste.maintain({ limit: 5 });
    expect(result.matchesDeleted).toBeGreaterThanOrEqual(1);
    const rows = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM taste_matches WHERE (user_a = $1 AND user_b = $2) OR (user_a = $3 AND user_b = $4)`,
      [low, high, lowC, highC],
    );
    expect(rows[0]!.n).toBe(1);
  });
});

describe('what the schema refuses', () => {
  it('has a pair stored in one order only, scores in range and weights above zero', async () => {
    const a = await signup(ctx().app);
    const b = await signup(ctx().app);
    const [low, high] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    const insert = (first: string, second: string, score: number) =>
      sql(
        `INSERT INTO taste_matches (user_a, user_b, score, confidence, co_rated, loved_together)
         VALUES ($1, $2, $3, 0.5, 0, 0)`,
        [first, second, score],
      );
    await expect(insert(high, low, 50)).rejects.toThrow();
    await expect(insert(low, high, 101)).rejects.toThrow();
    await expect(insert(low, high, -1)).rejects.toThrow();
    await insert(low, high, 100);
    await expect(
      sql(
        `INSERT INTO user_taste_features (user_id, feature_type, feature_id, weight, works, rated_count, rating_sum)
         VALUES ($1, 'genre', '1', 0, 1, 0, 0)`,
        [a.id],
      ),
    ).rejects.toThrow();
    await expect(
      sql(
        `INSERT INTO user_taste_features (user_id, feature_type, feature_id, weight, works, rated_count, rating_sum)
         VALUES ($1, 'mood', '1', 0.5, 1, 0, 0)`,
        [a.id],
      ),
    ).rejects.toThrow();
  });
});
