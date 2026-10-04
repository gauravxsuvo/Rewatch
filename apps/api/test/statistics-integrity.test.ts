import type { MergeResult, Stats } from '@rewatch/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyChange } from '../src/modules/tracking/engine';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);
const statistics = () => ctx().app.services.statistics;

const statsOf = async (owner: SignedUpUser, query = '') => {
  const res = await as(null).get(`/v1/users/${owner.username}/stats${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Stats>();
};
const hasBaseline = async (user: SignedUpUser) =>
  (
    await sql<{ ok: boolean }>(
      'SELECT stats_checked_at IS NOT NULL AS ok FROM user_stats WHERE user_id = $1',
      [user.id],
    )
  )[0]!.ok;

/** The stored rows equal a fresh recompute, and no fault cleared the baseline. */
async function exact(user: SignedUpUser, context = '') {
  expect(await hasBaseline(user), `baseline was cleared ${context}`).toBe(true);
  expect(await statistics().verify(user.id), `rows differ from a recompute ${context}`).toBe(0);
}

// ── A small world to act in ──────────────────────────────────────────────────

interface World {
  films: string[];
  series: Array<Awaited<ReturnType<typeof works.series>>>;
  albums: Array<Awaited<ReturnType<typeof works.album>>>;
}
let world: World;

beforeAll(async () => {
  const directors = [await works.person('Dir One'), await works.person('Dir Two')];
  const actors = [];
  for (let i = 0; i < 8; i += 1) actors.push(await works.person(`Star ${i}`));
  const films: string[] = [];
  const specs: Array<[number, number | undefined, string[]]> = [
    [1957, 96, ['drama']],
    [1994, 142, ['drama', 'crime']],
    [1999, undefined, ['comedy', 'documentary']],
    [2004, 110, ['anime', 'fantasy']],
    [2021, 155, ['science-fiction', 'thriller']],
  ];
  for (const [index, [year, runtime, tags]] of specs.entries()) {
    const film = await works.film({ releaseYear: year, runtime });
    await works.tag(film, ...tags);
    await works.credit(film, directors[index % 2]!, 'director');
    for (let place = 0; place < 4; place += 1) {
      await works.credit(film, actors[(index + place) % actors.length]!, 'cast', place);
    }
    films.push(film);
  }
  const series = [
    await works.series([3, 3], { episodeRuntime: 42, runtime: 40, releaseYear: 2008 }),
    await works.series([2, 2], { runtime: 24, releaseYear: 2015, specials: 1 }),
  ];
  await works.tag(series[0]!.series, 'drama');
  await works.tag(series[1]!.series, 'anime', 'fantasy');
  await works.credit(series[0]!.series, directors[0]!, 'creator');
  const albums = [
    await works.album(4, { durationMs: 45 * 60_000, releaseYear: 1997 }),
    await works.album(3, { trackMs: 4 * 60_000, releaseYear: 2012 }),
  ];
  const artist = await works.person('Band');
  for (const album of albums) await works.credit(album.album, artist, 'artist');
  await works.tag(albums[0]!.album, 'rock');
  world = { films, series, albums };
});

// ── Incremental equals recompute ─────────────────────────────────────────────

/** A small deterministic generator, so a failing sequence can be replayed from its seed. */
function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 86_400_000;

describe('the rows kept as people act equal a recompute from scratch (ADR-050)', () => {
  const SEEDS = [1, 7, 42, 2024, 99_991];
  const STEPS = 45;

  it.each(SEEDS)('after every step of a random sequence (seed %i)', async (seed) => {
    const rng = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
    const user = await signup(ctx().app);
    const entries: Array<{ id: string; mediaId: string }> = [];

    const allWorks = [
      ...world.films,
      ...world.series.map((s) => s.series),
      ...world.albums.map((a) => a.album),
    ];
    const episodes = world.series.flatMap((s) => [...s.episodes.flat(), ...s.specials]);
    const tracks = world.albums.flatMap((a) => a.tracks);
    const containers = world.series.flatMap((s) => [s.series, ...s.seasons]);
    const anything = [...allWorks, ...episodes, ...tracks];
    const date = () =>
      new Date(Date.now() - Math.floor(rng() * 8 * 365) * DAY).toISOString().slice(0, 10);
    const ratingValue = () => pick([null, 10, 30, 50, 70, 90, 100]);
    const ok = (res: { statusCode: number; body: string }, what: string) => {
      // Refusals that are the API's rules (a bad status for a kind) are fine; faults are not.
      expect(res.statusCode, `${what}: ${res.body}`).toBeLessThan(500);
    };

    const operations: Array<[string, () => Promise<void>]> = [
      [
        'watch/unwatch',
        async () => {
          const target = pick([...world.films, ...world.albums.map((a) => a.album), ...tracks]);
          ok(
            await as(user).put(`/v1/me/media/${target}`, { status: pick(['completed', null]) }),
            'watch',
          );
        },
      ],
      [
        'rate',
        async () => {
          ok(
            await as(user).put(`/v1/me/media/${pick(anything)}`, { rating: ratingValue() }),
            'rate',
          );
        },
      ],
      [
        'like',
        async () => {
          ok(await as(user).put(`/v1/me/media/${pick(anything)}`, { liked: rng() < 0.5 }), 'like');
        },
      ],
      [
        'log',
        async () => {
          const mediaId = pick(anything);
          const res = await as(user).post('/v1/me/diary', {
            mediaId,
            consumedOn: date(),
            ...(rng() < 0.3 ? { isRepeat: true } : {}),
            ...(rng() < 0.4 ? { rating: ratingValue() ?? undefined } : {}),
          });
          ok(res, 'log');
          if (res.statusCode === 201) {
            entries.push({ id: res.json<{ entry: { id: string } }>().entry.id, mediaId });
          }
        },
      ],
      [
        'move an entry',
        async () => {
          if (entries.length === 0) return;
          const entry = pick(entries);
          ok(await as(user).patch(`/v1/me/diary/${entry.id}`, { consumedOn: date() }), 'move');
        },
      ],
      [
        'delete an entry',
        async () => {
          if (entries.length === 0) return;
          const [entry] = entries.splice(Math.floor(rng() * entries.length), 1);
          ok(await as(user).del(`/v1/me/diary/${entry!.id}`), 'delete entry');
        },
      ],
      [
        'series status',
        async () => {
          const target = pick(containers);
          ok(
            await as(user).put(`/v1/me/media/${target}`, {
              status: pick(['in_progress', 'completed', 'paused', 'dropped', null]),
            }),
            'series status',
          );
        },
      ],
      [
        'tick an episode',
        async () => {
          ok(
            await as(user).put(`/v1/me/media/${pick(episodes)}`, {
              status: pick(['completed', null]),
            }),
            'tick',
          );
        },
      ],
      [
        'mark progress',
        async () => {
          const show = pick(world.series);
          const body =
            rng() < 0.3
              ? { mode: 'clear' }
              : rng() < 0.5
                ? { mode: 'complete' }
                : { mode: 'complete', through: pick(show.episodes.flat()) };
          ok(
            await as(user).post(
              `/v1/me/media/${pick([show.series, pick(show.seasons)])}/progress`,
              body,
            ),
            'progress',
          );
        },
      ],
      [
        'queue',
        async () => {
          const target = pick(allWorks);
          if (rng() < 0.6) ok(await as(user).post('/v1/me/backlog', { mediaId: target }), 'queue');
          else ok(await as(user).del(`/v1/me/backlog/${target}`), 'unqueue');
        },
      ],
      [
        'clear',
        async () => {
          ok(await as(user).del(`/v1/me/media/${pick(anything)}`), 'clear');
        },
      ],
    ];

    for (let step = 1; step <= STEPS; step += 1) {
      const [name, run] = pick(operations);
      await run();
      await exact(user, `after step ${step} (${name}) of seed ${seed}`);
    }
    // And the page agrees with itself: all-time works = the 'total' rows.
    const page = await statsOf(user);
    expect(page.overview.works).toBe(
      page.overview.byKind.reduce((total, kind) => total + kind.works, 0),
    );
  });
});

// ── Baselines ────────────────────────────────────────────────────────────────

/** A person as accounts looked before Phase 12: tracking rows, no statistics, no baseline. */
async function legacyUser() {
  const user = await signup(ctx().app);
  const [film, other] = [world.films[1]!, world.films[2]!];
  await sql(
    `INSERT INTO user_media (user_id, media_id, status, rating, status_changed_at, rated_at)
     VALUES ($1, $2, 'completed', 90, '2019-05-05 12:00+00', '2019-05-06 12:00+00'),
            ($1, $3, NULL, 60, NULL, '2020-02-02 12:00+00')`,
    [user.id, film, other],
  );
  await sql(
    `INSERT INTO diary_entries (user_id, media_id, consumed_on, is_repeat)
     VALUES ($1, $2, '2019-05-05', false), ($1, $2, '2022-01-01', true)`,
    [user.id, film],
  );
  await sql('UPDATE user_stats SET stats_checked_at = NULL WHERE user_id = $1', [user.id]);
  return user;
}

describe('baselines', () => {
  it('are rebuilt when the page is first read', async () => {
    const user = await legacyUser();
    expect(await hasBaseline(user)).toBe(false);
    const page = await statsOf(user);
    expect(page.overview).toMatchObject({ works: 2, viewings: 3, rewatches: 1 });
    expect(page.years).toEqual(['2022', '2020', '2019']);
    expect(await hasBaseline(user)).toBe(true);
    await exact(user);
  });

  it('are rebuilt at the first write, which then counts as one more change on top of the old data', async () => {
    const user = await legacyUser();
    const extra = world.films[0]!;
    expect((await as(user).put(`/v1/me/media/${extra}`, { status: 'completed' })).statusCode).toBe(
      200,
    );
    expect(await hasBaseline(user)).toBe(true);
    const page = await statsOf(user);
    expect(page.overview.works).toBe(3);
    await exact(user);
  });

  it('are what the nightly job builds first, within its limit', async () => {
    const users = [await legacyUser(), await legacyUser(), await legacyUser()];
    const result = await statistics().reconcile({ limit: 2 });
    expect(result).toMatchObject({ checked: 2, built: 2, drifted: 0 });
    expect((await Promise.all(users.map(hasBaseline))).filter(Boolean)).toHaveLength(2);
    const rest = await statistics().reconcile({ limit: 1 });
    expect(rest).toMatchObject({ checked: 1, built: 1 });
    for (const user of users) await exact(user);
  });

  it('are cleared for everyone who tracks works that were merged', async () => {
    const [moderator, onlyDuplicate, onlySurvivor, both] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await sql(`UPDATE users SET role = 'moderator' WHERE id = $1`, [moderator.id]);
    const [duplicate, survivor] = [
      await works.film({ runtime: 100, releaseYear: 1990 }),
      await works.film({ runtime: 100, releaseYear: 1990 }),
    ];
    await works.tag(survivor, 'drama');
    const act = async (user: SignedUpUser, id: string) =>
      expect((await as(user).put(`/v1/me/media/${id}`, { status: 'completed' })).statusCode).toBe(
        200,
      );
    await act(onlyDuplicate, duplicate);
    await act(onlySurvivor, survivor);
    await act(both, duplicate);
    await act(both, survivor);
    const bystander = await signup(ctx().app);
    await act(bystander, world.films[0]!);

    const res = await as(moderator).post('/v1/admin/catalog/media/merge', {
      fromId: duplicate,
      intoId: survivor,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MergeResult>().intoId).toBe(survivor);

    for (const user of [onlyDuplicate, onlySurvivor, both])
      expect(await hasBaseline(user)).toBe(false);
    expect(await hasBaseline(bystander)).toBe(true);

    // Reading rebuilds, and the survivor carries the lot; someone with both counts once.
    expect((await statsOf(onlyDuplicate)).top.genres).toMatchObject([{ slug: 'drama', works: 1 }]);
    expect((await statsOf(both)).overview).toMatchObject({ works: 1, viewings: 1 });
    expect((await statsOf(onlySurvivor)).overview.works).toBe(1);
    for (const user of [onlyDuplicate, onlySurvivor, both]) await exact(user);
  });
});

// ── Repair ───────────────────────────────────────────────────────────────────

describe('reconciliation', () => {
  it('repairs rows that drifted (tampering, catalog changes) and counts them', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ runtime: 100, releaseYear: 1991 });
    await works.tag(film, 'drama');
    await as(user).put(`/v1/me/media/${film}`, { status: 'completed' });
    await as(user).put(`/v1/me/media/${film}`, { rating: 80 });
    await exact(user);

    // A genre added to the catalog after the viewing is not in the rows until a rebuild.
    await works.tag(film, 'crime');
    expect(await statistics().verify(user.id)).toBeGreaterThan(0);

    // Tampering: a wrong count, a missing row and an invented one.
    await sql(
      `UPDATE user_feature_stats SET works = 9, rated_count = 9, rating_sum = 90
               WHERE user_id = $1 AND feature_type = 'total'`,
      [user.id],
    );
    await sql(`DELETE FROM user_period_stats WHERE user_id = $1`, [user.id]);
    await sql(
      `INSERT INTO user_feature_stats (user_id, period, feature_type, feature_id, category, works)
       VALUES ($1, '1999', 'decade', '1990', 'film', 1)`,
      [user.id],
    );
    await sql('UPDATE user_stats SET liked_count = 5, backlog_count = 7 WHERE user_id = $1', [
      user.id,
    ]);

    // Our person is the oldest checked, so the job reaches them first among the valid baselines.
    const result = await statistics().reconcile({ limit: 100_000 });
    expect(result.drifted).toBeGreaterThanOrEqual(1);
    await exact(user);
    const page = await statsOf(user);
    expect(page.overview).toMatchObject({ works: 1, minutes: 100 });
    expect(page.top.genres.map((entry) => entry.slug).sort()).toEqual(['crime', 'drama']);
    expect(page.now).toMatchObject({ liked: 0, backlog: 0 });
    expect(page.years).toEqual([new Date().toISOString().slice(0, 4)]);
  });

  it('does nothing to exact rows, and stops when its time is up', async () => {
    const user = await signup(ctx().app);
    await as(user).put(`/v1/me/media/${world.films[0]}`, { status: 'completed' });
    const result = await statistics().reconcile({ limit: 100_000 });
    expect(result.drifted).toBe(0);
    expect((await statistics().reconcile({ budgetMs: -1 })).checked).toBe(0);
    await exact(user);
  });

  it('moves the checked time forward, so the next run starts with someone else', async () => {
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    await sql(
      `UPDATE user_stats SET stats_checked_at = '2001-01-01' WHERE user_id = ANY($1::uuid[])`,
      [[a.id, b.id]],
    );
    await statistics().reconcile({ limit: 1 });
    const rows = await sql<{ user_id: string; old: boolean }>(
      `SELECT user_id, stats_checked_at < '2002-01-01' AS old FROM user_stats WHERE user_id = ANY($1::uuid[])`,
      [[a.id, b.id]],
    );
    expect(rows.filter((row) => row.old)).toHaveLength(1);
  });
});

// ── Faults, rollbacks and concurrency ────────────────────────────────────────

describe('the tracking write comes first', () => {
  it('succeeds even if updating the statistics fails, and the rows are rebuilt later', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ runtime: 90 });
    await sql(`CREATE FUNCTION fail_stats() RETURNS trigger LANGUAGE plpgsql AS
               $$ BEGIN RAISE EXCEPTION 'simulated statistics fault'; END $$`);
    await sql(`CREATE TRIGGER fail_stats BEFORE INSERT ON user_feature_stats
               FOR EACH ROW EXECUTE FUNCTION fail_stats()`);
    try {
      const res = await as(user).put(`/v1/me/media/${film}`, { status: 'completed', rating: 80 });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<{ status: string; rating: number }>()).toMatchObject({
        status: 'completed',
        rating: 80,
      });
      // The work's own aggregates (the other bookkeeper) are intact.
      const stats = await as(null).get(`/v1/media/${film}/stats`);
      expect(stats.json<{ ratingCount: number; completedCount: number }>()).toMatchObject({
        ratingCount: 1,
        completedCount: 1,
      });
      expect(await hasBaseline(user)).toBe(false);
    } finally {
      await sql('DROP TRIGGER fail_stats ON user_feature_stats');
      await sql('DROP FUNCTION fail_stats()');
    }
    expect((await statsOf(user)).overview).toMatchObject({ works: 1, minutes: 90, average: 4 });
    await exact(user);
  });

  it('leaves the statistics alone when the transaction is rolled back', async () => {
    const user = await signup(ctx().app);
    const [kept, undone] = [await works.film({ runtime: 100 }), await works.film({ runtime: 80 })];
    await as(user).put(`/v1/me/media/${kept}`, { status: 'completed' });
    const before = JSON.stringify(await statsOf(user));

    const tracking = ctx().app.services.tracking;
    await expect(
      tracking.run(user.id, async (context) => {
        const info = await tracking.infoOf(context.tx, undone);
        await applyChange(context, info, { status: 'completed', rating: 100, liked: true });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(JSON.stringify(await statsOf(user))).toBe(before);
    await exact(user);
  });

  it('stays exact when one person acts in parallel', async () => {
    const user = await signup(ctx().app);
    const jobs: Array<Promise<{ statusCode: number; body: string }>> = [];
    for (const [index, film] of world.films.entries()) {
      jobs.push(as(user).put(`/v1/me/media/${film}`, { status: 'completed' }));
      jobs.push(as(user).put(`/v1/me/media/${film}`, { rating: 20 + index * 20 }));
      jobs.push(
        as(user).post('/v1/me/diary', {
          mediaId: film,
          consumedOn: `20${10 + index}-04-0${index + 1}`,
        }),
      );
      jobs.push(as(user).put(`/v1/me/media/${film}`, { liked: true }));
    }
    for (const show of world.series) {
      jobs.push(as(user).post(`/v1/me/media/${show.series}/progress`, { mode: 'complete' }));
      jobs.push(as(user).put(`/v1/me/media/${show.episodes[0]![0]}`, { status: null }));
    }
    const results = await Promise.all(jobs);
    for (const res of results) expect(res.statusCode, res.body).toBeLessThan(500);
    await exact(user);
  });

  it('keeps people apart: one person acting never changes another’s rows', async () => {
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    await as(a).put(`/v1/me/media/${world.films[1]}`, { status: 'completed' });
    const before = JSON.stringify(await statsOf(a));
    await Promise.all(
      world.films.map((film) => as(b).put(`/v1/me/media/${film}`, { status: 'completed' })),
    );
    expect(JSON.stringify(await statsOf(a))).toBe(before);
    await exact(a);
    await exact(b);
  });
});
