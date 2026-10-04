import type {
  MediaProgressDetail,
  MediaState,
  MediaStats,
  Page,
  ProgressResult,
  RatedItem,
} from '@rewatch/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { mediaId, seedCatalog } from './support/catalog';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

beforeAll(async () => {
  await seedCatalog(ctx);
});

const MISSING = '00000000-0000-7000-8000-000000000000';

const stateOf = async (user: SignedUpUser, id: string) => {
  const res = await as(user).get(`/v1/me/media/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<MediaState>();
};

const statsOf = async (id: string) => {
  const res = await as(null).get(`/v1/media/${id}/stats`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<MediaStats>();
};

const rowCount = async (user: SignedUpUser) =>
  (
    await sql<{ n: number }>('SELECT count(*)::int AS n FROM user_media WHERE user_id = $1', [
      user.id,
    ])
  )[0]!.n;

const errorCode = (res: { json: () => unknown }) =>
  (res.json() as { error: { code: string } }).error.code;

const reconcile = () => ctx().app.services.tracking.reconcile();

describe('state of a work', () => {
  it('starts empty and reports what each kind accepts', async () => {
    const user = await signup(ctx().app);
    const film = await stateOf(user, await mediaId(ctx, 'film', 'arrival'));
    expect(film).toMatchObject({
      kind: 'film',
      verb: 'watch',
      allowedStatuses: ['completed'],
      status: null,
      rating: null,
      liked: false,
      completionCount: 0,
      inBacklog: false,
      progress: null,
    });
    const series = await stateOf(user, await mediaId(ctx, 'series', 'fleabag'));
    expect(series.allowedStatuses).toEqual(['in_progress', 'completed', 'paused', 'dropped']);
    expect(series.progress).toEqual({ completed: 0, total: 12 });
    expect((await stateOf(user, await mediaId(ctx, 'album', 'ok-computer'))).verb).toBe('listen');
  });

  it('requires sign-in, a real work and valid input', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    expect((await as(null).get(`/v1/me/media/${film}`)).statusCode).toBe(401);
    expect((await as(null).put(`/v1/me/media/${film}`, { liked: true })).statusCode).toBe(401);
    expect((await as(user).get(`/v1/me/media/${MISSING}`)).statusCode).toBe(404);
    expect((await as(user).put(`/v1/me/media/${MISSING}`, { liked: true })).statusCode).toBe(404);
    expect((await as(user).put(`/v1/me/media/${film}`, {})).statusCode).toBe(400);
    for (const rating of [0, 5, 75, 110, -10, 4.5, '80']) {
      const res = await as(user).put(`/v1/me/media/${film}`, { rating });
      expect(res.statusCode, `rating ${rating}`).toBe(400);
    }
    expect((await as(user).put(`/v1/me/media/${film}`, { stars: 4 })).statusCode).toBe(400);
    expect(await rowCount(user)).toBe(0);
  });

  it('does not track merged or adult works', async () => {
    const user = await signup(ctx().app);
    const [kept, merged, adult] = [await works.film(), await works.film(), await works.film()];
    await sql('UPDATE media SET merged_into_id = $2 WHERE id = $1', [merged, kept]);
    await sql('UPDATE media SET is_adult = true WHERE id = $1', [adult]);
    for (const id of [merged, adult]) {
      expect((await as(user).get(`/v1/me/media/${id}`)).statusCode).toBe(404);
      expect((await as(user).put(`/v1/me/media/${id}`, { liked: true })).statusCode).toBe(404);
      expect((await as(null).get(`/v1/media/${id}/stats`)).statusCode).toBe(404);
    }
    expect((await as(user).put(`/v1/me/media/${kept}`, { liked: true })).statusCode).toBe(200);
  });

  it('refuses statuses a kind does not have', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    for (const status of ['in_progress', 'paused', 'dropped']) {
      const res = await as(user).put(`/v1/me/media/${film}`, { status });
      expect(res.statusCode, status).toBe(400);
      expect(errorCode(res)).toBe('invalid_status');
    }
    const fixture = await mediaId(ctx, 'album', 'ok-computer');
    expect((await as(user).put(`/v1/me/media/${fixture}`, { status: 'dropped' })).statusCode).toBe(
      400,
    );
    const { seasons } = await works.series();
    expect(
      (await as(user).put(`/v1/me/media/${seasons[0]}`, { status: 'paused' })).statusCode,
    ).toBe(200);
    expect(await rowCount(user)).toBe(1);
  });

  it('rejects the database-level violation too (trigger and checks)', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await expect(
      sql(
        `INSERT INTO user_media (user_id, media_id, status, status_changed_at) VALUES ($1, $2, 'paused', now())`,
        [user.id, film],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql(`INSERT INTO user_media (user_id, media_id) VALUES ($1, $2)`, [user.id, film]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql(
        `INSERT INTO user_media (user_id, media_id, rating, rated_at) VALUES ($1, $2, 101, now())`,
        [user.id, film],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('upserts partially, and clearing everything removes the row', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    let res = await as(user).put(`/v1/me/media/${film}`, { rating: 90, liked: true });
    expect(res.json<MediaState>()).toMatchObject({ rating: 90, liked: true, status: null });
    res = await as(user).put(`/v1/me/media/${film}`, { status: 'completed' });
    expect(res.json<MediaState>()).toMatchObject({
      status: 'completed',
      rating: 90,
      liked: true,
      completionCount: 1,
    });
    // Idempotent.
    res = await as(user).put(`/v1/me/media/${film}`, { status: 'completed' });
    expect(res.json<MediaState>().completionCount).toBe(1);
    res = await as(user).put(`/v1/me/media/${film}`, { rating: null, liked: false });
    expect(res.json<MediaState>()).toMatchObject({
      rating: null,
      liked: false,
      status: 'completed',
    });
    expect(await rowCount(user)).toBe(1);
    res = await as(user).put(`/v1/me/media/${film}`, { status: null });
    expect(res.json<MediaState>()).toMatchObject({ status: null, completionCount: 0 });
    expect(await rowCount(user)).toBe(0);
  });

  it('keeps rated_at while the rating is unchanged', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await as(user).put(`/v1/me/media/${film}`, { rating: 70 });
    await sql(`UPDATE user_media SET rated_at = '2020-01-01T00:00:00Z' WHERE user_id = $1`, [
      user.id,
    ]);
    await as(user).put(`/v1/me/media/${film}`, { rating: 70, liked: true });
    const rated = () =>
      sql<{ rated_at: Date }>('SELECT rated_at FROM user_media WHERE user_id = $1', [user.id]);
    expect((await rated())[0]!.rated_at.toISOString()).toBe('2020-01-01T00:00:00.000Z');
    await as(user).put(`/v1/me/media/${film}`, { rating: 80 });
    expect((await rated())[0]!.rated_at.getUTCFullYear()).toBeGreaterThan(2020);
  });

  it('DELETE clears status, rating and like', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await as(user).put(`/v1/me/media/${film}`, { status: 'completed', rating: 60, liked: true });
    const res = await as(user).del(`/v1/me/media/${film}`);
    expect(res.statusCode).toBe(200);
    expect(res.json<MediaState>()).toMatchObject({ status: null, rating: null, liked: false });
    expect(await rowCount(user)).toBe(0);
    expect(await statsOf(film)).toMatchObject({ ratingCount: 0, likeCount: 0, completedCount: 0 });
  });

  it('tracks albums and tracks like films', async () => {
    const user = await signup(ctx().app);
    const { album, tracks } = await works.album();
    await as(user).put(`/v1/me/media/${album}`, { status: 'completed', rating: 100 });
    await as(user).put(`/v1/me/media/${tracks[0]}`, { liked: true });
    expect(await stateOf(user, album)).toMatchObject({
      verb: 'listen',
      status: 'completed',
      progress: null,
    });
    expect((await statsOf(tracks[0]!)).likeCount).toBe(1);
  });
});

describe('media stats', () => {
  it('are zeros for an untracked work and 404 for a missing one', async () => {
    const stats = await statsOf(await works.film());
    expect(stats).toMatchObject({
      ratingCount: 0,
      ratingAverage: null,
      completedCount: 0,
      inProgressCount: 0,
      backlogCount: 0,
      likeCount: 0,
    });
    expect(stats.histogram).toEqual(new Array(10).fill(0));
    expect((await as(null).get(`/v1/media/${MISSING}/stats`)).statusCode).toBe(404);
  });

  it('follow ratings, re-ratings and removals exactly', async () => {
    const [a, b, c] = [await signup(ctx().app), await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    await as(a).put(`/v1/me/media/${film}`, { rating: 100, liked: true });
    await as(b).put(`/v1/me/media/${film}`, { rating: 70, status: 'completed' });
    await as(c).put(`/v1/me/media/${film}`, { rating: 70 });

    let stats = await statsOf(film);
    expect(stats).toMatchObject({
      ratingCount: 3,
      ratingAverage: 4,
      completedCount: 1,
      likeCount: 1,
    });
    expect(stats.histogram).toEqual([0, 0, 0, 0, 0, 0, 2, 0, 0, 1]);

    await as(a).put(`/v1/me/media/${film}`, { rating: 20 }); // moves bucket
    await as(c).put(`/v1/me/media/${film}`, { rating: null }); // removes
    await as(b).del(`/v1/me/media/${film}`); // whole row
    stats = await statsOf(film);
    expect(stats).toMatchObject({
      ratingCount: 1,
      ratingAverage: 1,
      completedCount: 0,
      likeCount: 1,
    });
    expect(stats.histogram).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('round half-star averages to two decimals', async () => {
    const [a, b, c] = [await signup(ctx().app), await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    for (const [user, rating] of [
      [a, 10],
      [b, 30],
      [c, 30],
    ] as const) {
      await as(user).put(`/v1/me/media/${film}`, { rating });
    }
    expect((await statsOf(film)).ratingAverage).toBe(1.17); // (10+30+30)/3/20
  });

  it('stay exact under parallel changes by one user and by many users', async () => {
    const film = await works.film();
    const solo = await signup(ctx().app);
    const ratings = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 50, 40];
    const results = await Promise.all(
      ratings.map((rating) => as(solo).put(`/v1/me/media/${film}`, { rating, liked: rating > 50 })),
    );
    expect(results.map((r) => r.statusCode)).toEqual(ratings.map(() => 200));
    const final = await stateOf(solo, film);
    expect(await statsOf(film)).toMatchObject({ ratingCount: 1, likeCount: final.liked ? 1 : 0 });

    const crowd = await Promise.all(Array.from({ length: 12 }, () => signup(ctx().app)));
    const given = crowd.map((_user, i) => ((i % 10) + 1) * 10);
    await Promise.all(
      crowd.map((user, i) =>
        as(user).put(`/v1/me/media/${film}`, { rating: given[i], status: 'completed' }),
      ),
    );

    const stats = await statsOf(film);
    const sum = final.rating! + given.reduce((a, b) => a + b, 0);
    expect(stats.ratingCount).toBe(13);
    expect(stats.ratingAverage).toBe(Math.round((sum / 13 / 20) * 100) / 100);
    expect(stats.histogram.reduce((a, b) => a + b, 0)).toBe(13);
    expect(stats.completedCount).toBe(12);

    // The aggregates match what recomputing from the rows gives.
    expect(await reconcile()).toMatchObject({ stats: 0 });
  });
});

describe('episode progress', () => {
  it('rolls up from episodes to seasons to the series, and back down', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([6, 6]);
    const [season1, season2] = s.episodes as [string[], string[]];

    expect(
      (await as(user).put(`/v1/me/media/${season1[0]}`, { status: 'completed' })).statusCode,
    ).toBe(200);
    expect(await stateOf(user, s.seasons[0]!)).toMatchObject({
      status: 'in_progress',
      progress: { completed: 1, total: 6 },
    });
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'in_progress',
      progress: { completed: 1, total: 12 },
    });
    expect(await statsOf(s.series)).toMatchObject({ inProgressCount: 1, completedCount: 0 });

    for (const episode of season1.slice(1)) {
      await as(user).put(`/v1/me/media/${episode}`, { status: 'completed' });
    }
    expect(await stateOf(user, s.seasons[0]!)).toMatchObject({
      status: 'completed',
      completionCount: 1,
    });
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'in_progress',
      progress: { completed: 6, total: 12 },
    });

    for (const episode of season2) {
      await as(user).put(`/v1/me/media/${episode}`, { status: 'completed' });
    }
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'completed',
      completionCount: 1,
    });
    expect(await statsOf(s.series)).toMatchObject({ inProgressCount: 0, completedCount: 1 });

    // Unmarking one episode undoes the completion up the chain.
    await as(user).put(`/v1/me/media/${season2[5]}`, { status: null });
    expect(await stateOf(user, s.seasons[1]!)).toMatchObject({ status: 'in_progress' });
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'in_progress',
      progress: { completed: 11, total: 12 },
    });

    // The stored counter agrees with the live count, and so do the aggregates.
    const [row] = await sql<{ progress_count: number }>(
      'SELECT progress_count FROM user_media WHERE user_id = $1 AND media_id = $2',
      [user.id, s.series],
    );
    expect(row!.progress_count).toBe(11);
    expect(await reconcile()).toMatchObject({ stats: 0, progress: 0 });
  });

  it('marks everything watched, or through an episode, in series order', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([6, 6]);

    let res = await as(user).post(`/v1/me/media/${s.series}/progress`, {
      mode: 'complete',
      through: s.episodes[1]![2],
    });
    expect(res.statusCode, res.body).toBe(200);
    let body = res.json<ProgressResult>();
    expect(body.state).toMatchObject({
      status: 'in_progress',
      progress: { completed: 9, total: 12 },
    });
    expect(body.progress.completed).toBe(9);
    expect(body.progress.children).toEqual([
      { id: s.seasons[0], completed: 6, total: 6 },
      { id: s.seasons[1], completed: 3, total: 6 },
    ]);
    expect(await stateOf(user, s.seasons[0]!)).toMatchObject({ status: 'completed' });
    expect(await stateOf(user, s.seasons[1]!)).toMatchObject({ status: 'in_progress' });

    res = await as(user).post(`/v1/me/media/${s.series}/progress`, { mode: 'complete' });
    body = res.json<ProgressResult>();
    expect(body.state).toMatchObject({
      status: 'completed',
      progress: { completed: 12, total: 12 },
    });

    res = await as(user).post(`/v1/me/media/${s.seasons[1]}/progress`, { mode: 'clear' });
    body = res.json<ProgressResult>();
    expect(body.state).toMatchObject({ status: null, progress: { completed: 0, total: 6 } });
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'in_progress',
      progress: { completed: 6, total: 12 },
    });
    expect(await reconcile()).toMatchObject({ stats: 0, progress: 0 });
  });

  it('marks a season through an episode and rolls up to the series', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([4, 4]);
    const res = await as(user).post(`/v1/me/media/${s.seasons[1]}/progress`, {
      mode: 'complete',
      through: s.episodes[1]![1],
    });
    expect(res.json<ProgressResult>().state).toMatchObject({
      status: 'in_progress',
      progress: { completed: 2, total: 4 },
    });
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'in_progress',
      progress: { completed: 2, total: 8 },
    });
  });

  it('rejects "through" outside the series, and progress on films', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([3]);
    const other = await works.series([3]);
    const res = await as(user).post(`/v1/me/media/${s.series}/progress`, {
      mode: 'complete',
      through: other.episodes[0]![0],
    });
    expect(res.statusCode).toBe(400);
    expect(errorCode(res)).toBe('invalid_progress');
    expect(await rowCount(user)).toBe(0);

    const film = await works.film();
    expect(
      (await as(user).post(`/v1/me/media/${film}/progress`, { mode: 'complete' })).statusCode,
    ).toBe(400);
    expect((await as(user).get(`/v1/me/media/${film}/progress`)).statusCode).toBe(400);
    const clearThrough = await as(user).post(`/v1/me/media/${s.series}/progress`, {
      mode: 'clear',
      through: s.episodes[0]![0],
    });
    expect(clearThrough.statusCode).toBe(400);
  });

  it('lists progress by child: seasons for a series, watched episodes for a season', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([6, 6]);
    await as(user).put(`/v1/me/media/${s.episodes[1]![0]}`, { status: 'completed' });
    await as(user).put(`/v1/me/media/${s.episodes[1]![4]}`, { status: 'completed' });
    const forSeries = (
      await as(user).get(`/v1/me/media/${s.series}/progress`)
    ).json<MediaProgressDetail>();
    expect(forSeries).toEqual({
      completed: 2,
      total: 12,
      children: [{ id: s.seasons[1], completed: 2, total: 6 }],
    });
    const forSeason = (
      await as(user).get(`/v1/me/media/${s.seasons[1]}/progress`)
    ).json<MediaProgressDetail>();
    expect(forSeason.children.map((c) => c.id)).toEqual([s.episodes[1]![0], s.episodes[1]![4]]);
  });

  it('completing a series by status marks its episodes; clearing the status unmarks them but keeps their ratings', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([6, 6]);
    await as(user).put(`/v1/me/media/${s.episodes[0]![1]}`, { rating: 80 });

    let res = await as(user).put(`/v1/me/media/${s.series}`, { status: 'completed' });
    expect(res.json<MediaState>()).toMatchObject({
      status: 'completed',
      progress: { completed: 12, total: 12 },
    });
    expect(await stateOf(user, s.seasons[0]!)).toMatchObject({ status: 'completed' });
    // 12 episodes, 2 seasons and the series.
    expect(
      await sql('SELECT 1 FROM user_media WHERE user_id = $1 AND status = $2', [
        user.id,
        'completed',
      ]),
    ).toHaveLength(15);

    res = await as(user).put(`/v1/me/media/${s.series}`, { status: null });
    expect(res.json<MediaState>()).toMatchObject({
      status: null,
      progress: { completed: 0, total: 12 },
    });
    // Only the rated episode's row survives.
    const rows = await sql<{ media_id: string; rating: number | null; status: string | null }>(
      'SELECT media_id, rating, status FROM user_media WHERE user_id = $1',
      [user.id],
    );
    expect(rows).toEqual([{ media_id: s.episodes[0]![1], rating: 80, status: null }]);
    expect(await statsOf(s.series)).toMatchObject({ completedCount: 0, inProgressCount: 0 });
    expect(await reconcile()).toMatchObject({ stats: 0, progress: 0 });
  });

  it('keeps the series aggregates right through bulk changes by several users', async () => {
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    const s = await works.series([6, 6]);
    await as(a).put(`/v1/me/media/${s.series}`, { status: 'completed' });
    await as(b).post(`/v1/me/media/${s.series}/progress`, {
      mode: 'complete',
      through: s.episodes[0]![2],
    });
    await as(a).post(`/v1/me/media/${s.seasons[0]}/progress`, { mode: 'clear' });
    // a: season 2 done, season 1 cleared → series in progress; b: three episodes → in progress.
    expect(await statsOf(s.series)).toMatchObject({ completedCount: 0, inProgressCount: 2 });
    expect(await statsOf(s.episodes[0]![0]!)).toMatchObject({ completedCount: 1 }); // only b
    expect(await statsOf(s.episodes[1]![0]!)).toMatchObject({ completedCount: 1 }); // only a
    expect(await statsOf(s.seasons[1]!)).toMatchObject({ completedCount: 1 });
    expect(await reconcile()).toMatchObject({ stats: 0, progress: 0 });
  });

  it('does not count unaired episodes or specials towards completion', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([6, 6], { unaired: 1, specials: 1 });
    expect((await stateOf(user, s.series)).progress).toEqual({ completed: 0, total: 11 });
    expect((await stateOf(user, s.seasons[1]!)).progress).toEqual({ completed: 0, total: 5 });

    await as(user).post(`/v1/me/media/${s.series}/progress`, { mode: 'complete' });
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'completed',
      progress: { completed: 11, total: 11 },
    });
    // The unaired episode and the special were left alone.
    const untouched = [s.episodes[1]![5]!, s.specials[0]!];
    expect(
      await sql('SELECT 1 FROM user_media WHERE user_id = $1 AND media_id = ANY($2)', [
        user.id,
        untouched,
      ]),
    ).toHaveLength(0);

    // A special can be watched on its own without disturbing the series.
    await as(user).put(`/v1/me/media/${s.specials[0]}`, { status: 'completed' });
    expect(await stateOf(user, s.specialsSeason!)).toMatchObject({
      status: 'completed',
      progress: { completed: 1, total: 1 },
    });
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'completed',
      progress: { completed: 11, total: 11 },
    });
    expect(await reconcile()).toMatchObject({ stats: 0, progress: 0 });
  });

  it('completes a series that has nothing aired yet, on the user’s word', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([2], { unaired: 2 });
    expect((await stateOf(user, s.series)).progress).toEqual({ completed: 0, total: 0 });
    const res = await as(user).put(`/v1/me/media/${s.series}`, { status: 'completed' });
    expect(res.json<MediaState>()).toMatchObject({
      status: 'completed',
      progress: { completed: 0, total: 0 },
    });
  });

  it('serialises a user’s racing episode and season changes without deadlock', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([6, 6]);
    const calls = [
      ...s.episodes[0]!.map((episode) =>
        as(user).put(`/v1/me/media/${episode}`, { status: 'completed' }),
      ),
      as(user).post(`/v1/me/media/${s.seasons[0]}/progress`, { mode: 'clear' }),
      as(user).post(`/v1/me/media/${s.series}/progress`, { mode: 'complete' }),
      ...s.episodes[1]!.map((episode) => as(user).put(`/v1/me/media/${episode}`, { status: null })),
    ];
    const results = await Promise.all(calls);
    expect(results.map((r) => r.statusCode)).toEqual(calls.map(() => 200));
    // Whatever order they ran in, the stored state is consistent and the aggregates match.
    expect(await reconcile()).toMatchObject({ stats: 0, progress: 0 });
  });

  it('keeps users apart: one user’s progress never shows in another’s', async () => {
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    const s = await works.series([3]);
    await as(a).post(`/v1/me/media/${s.series}/progress`, { mode: 'complete' });
    expect(await stateOf(b, s.series)).toMatchObject({
      status: null,
      progress: { completed: 0, total: 3 },
    });
    expect(await rowCount(b)).toBe(0);
  });
});

describe('the backlog and tracking', () => {
  it('takes a film off the backlog when it is completed', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    expect((await as(user).post('/v1/me/backlog', { mediaId: film })).statusCode).toBe(201);
    expect((await stateOf(user, film)).inBacklog).toBe(true);
    expect((await statsOf(film)).backlogCount).toBe(1);

    await as(user).put(`/v1/me/media/${film}`, { rating: 80 }); // rating alone keeps it queued
    expect((await stateOf(user, film)).inBacklog).toBe(true);

    await as(user).put(`/v1/me/media/${film}`, { status: 'completed' });
    expect((await stateOf(user, film)).inBacklog).toBe(false);
    expect((await statsOf(film)).backlogCount).toBe(0);
  });

  it('takes a series off the backlog once an episode is watched', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([3]);
    await as(user).post('/v1/me/backlog', { mediaId: s.series });
    await as(user).put(`/v1/me/media/${s.episodes[0]![0]}`, { status: 'completed' });
    expect((await stateOf(user, s.series)).inBacklog).toBe(false);
    expect((await statsOf(s.series)).backlogCount).toBe(0);
  });

  it('keeps a work on the backlog when paused or dropped', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([3]);
    await as(user).post('/v1/me/backlog', { mediaId: s.series });
    await as(user).put(`/v1/me/media/${s.series}`, { status: 'paused' });
    expect((await stateOf(user, s.series)).inBacklog).toBe(true);
  });
});

describe('ratings listing', () => {
  async function rate(user: SignedUpUser) {
    const rated: Array<{ id: string; rating: number; ago: number }> = [];
    for (const [rating, ago] of [
      [80, 400],
      [100, 300],
      [60, 200],
      [100, 100],
    ] as const) {
      const id = await works.film();
      await as(user).put(`/v1/me/media/${id}`, { rating, liked: rating === 100 });
      await sql(
        `UPDATE user_media SET rated_at = now() - make_interval(secs => $3) WHERE user_id = $1 AND media_id = $2`,
        [user.id, id, ago],
      );
      rated.push({ id, rating, ago });
    }
    const series = await works.series([1]);
    await as(user).put(`/v1/me/media/${series.series}`, { rating: 90 });
    return { films: rated, series: series.series };
  }

  it('lists newest ratings first, best first, by kind, and pages through them', async () => {
    const user = await signup(ctx().app);
    const { films, series } = await rate(user);
    const ids = (page: Page<RatedItem>) => page.items.map((item) => item.media.id);

    const recent = (await as(null).get(`/v1/users/${user.username}/ratings`)).json<
      Page<RatedItem>
    >();
    expect(ids(recent)).toEqual([series, films[3]!.id, films[2]!.id, films[1]!.id, films[0]!.id]);
    expect(recent.items[1]).toMatchObject({ rating: 100, liked: true });

    const best = (await as(null).get(`/v1/users/${user.username}/ratings?sort=highest`)).json<
      Page<RatedItem>
    >();
    expect(best.items.map((item) => item.rating)).toEqual([100, 100, 90, 80, 60]);
    expect(ids(best).slice(0, 2)).toEqual([films[3]!.id, films[1]!.id]); // ties: newest first

    const onlyFilms = (await as(null).get(`/v1/users/${user.username}/ratings?kind=film`)).json<
      Page<RatedItem>
    >();
    expect(onlyFilms.items).toHaveLength(4);

    for (const sort of ['recent', 'highest']) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res = await as(null).get(
          `/v1/users/${user.username}/ratings?sort=${sort}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        );
        const page = res.json<Page<RatedItem>>();
        seen.push(...ids(page));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen, sort).toEqual(sort === 'recent' ? ids(recent) : ids(best));
    }
    expect(
      (await as(null).get(`/v1/users/${user.username}/ratings?cursor=garbage`)).statusCode,
    ).toBe(400);
  });

  it('leaves out works that were merged away or are adult', async () => {
    const user = await signup(ctx().app);
    const { films } = await rate(user);
    await sql('UPDATE media SET is_adult = true WHERE id = $1', [films[0]!.id]);
    const page = (await as(null).get(`/v1/users/${user.username}/ratings`)).json<Page<RatedItem>>();
    expect(page.items.map((item) => item.media.id)).not.toContain(films[0]!.id);
    expect(page.items).toHaveLength(4);
  });

  it('honours ratings privacy, blocks and private accounts', async () => {
    const [owner, stranger, follower] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await as(owner).put(`/v1/me/media/${await works.film()}`, { rating: 80 });
    await as(follower).post(`/v1/users/${owner.username}/follow`);
    const url = `/v1/users/${owner.username}/ratings`;

    expect((await as(stranger).get(url)).statusCode).toBe(200);
    await as(owner).patch('/v1/me/settings', { ratingsVisibility: 'followers' });
    expect((await as(null).get(url)).statusCode).toBe(404);
    expect((await as(stranger).get(url)).statusCode).toBe(404);
    expect((await as(follower).get(url)).statusCode).toBe(200);
    expect((await as(owner).get(url)).statusCode).toBe(200);

    await as(owner).patch('/v1/me/settings', { ratingsVisibility: 'private' });
    expect((await as(follower).get(url)).statusCode).toBe(404);
    expect((await as(owner).get(url)).statusCode).toBe(200);

    await as(owner).patch('/v1/me/settings', {
      ratingsVisibility: 'public',
      requireFollowApproval: true,
    });
    expect((await as(stranger).get(url)).statusCode).toBe(404); // a private account hides it from strangers
    expect((await as(follower).get(url)).statusCode).toBe(200);

    await as(owner).patch('/v1/me/settings', { requireFollowApproval: false });
    await as(owner).post(`/v1/users/${stranger.username}/block`);
    expect((await as(stranger).get(url)).statusCode).toBe(404);
    expect((await as(null).get(`/v1/users/nobody_here/ratings`)).statusCode).toBe(404);

    // A profile says which sections the viewer may open.
    const profile = (await as(follower).get(`/v1/users/${owner.username}`)).json();
    expect(profile.access).toMatchObject({ diary: true, ratings: true, backlog: true });
  });
});

describe('aggregates and accounts', () => {
  it('reconcile repairs drift in aggregates and in series progress', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const queued = await works.film();
    const s = await works.series([3, 3]);
    await as(user).put(`/v1/me/media/${film}`, { rating: 80, liked: true, status: 'completed' });
    await as(user).post('/v1/me/backlog', { mediaId: queued });
    await as(user).put(`/v1/me/media/${s.episodes[0]![0]}`, { status: 'completed' });

    await sql(
      `UPDATE media_stats SET rating_count = 9, rating_sum = 1, completed_count = 7, like_count = 5,
         backlog_count = 3, rating_histogram = ARRAY[1,1,1,1,1,1,1,1,1,1] WHERE media_id = $1`,
      [film],
    );
    await sql(`UPDATE media_stats SET backlog_count = 4 WHERE media_id = $1`, [queued]);
    await sql(`UPDATE user_media SET progress_count = 9 WHERE user_id = $1 AND media_id = $2`, [
      user.id,
      s.series,
    ]);

    const repaired = await reconcile();
    expect(repaired.stats).toBe(2);
    expect(repaired.progress).toBe(1);
    expect(await statsOf(film)).toMatchObject({
      ratingCount: 1,
      ratingAverage: 4,
      completedCount: 1,
      likeCount: 1,
      backlogCount: 0,
    });
    expect((await statsOf(film)).histogram).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 0, 0]);
    expect((await statsOf(queued)).backlogCount).toBe(1);
    expect((await stateOf(user, s.series)).progress).toEqual({ completed: 1, total: 6 });
    // Running it again finds nothing to fix.
    expect(await reconcile()).toEqual({ stats: 0, progress: 0 });
  });

  it('erasing an account takes its ratings, completions and backlog out of the aggregates', async () => {
    const [leaver, stayer] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    const other = await works.film();
    for (const user of [leaver, stayer]) {
      await as(user).put(`/v1/me/media/${film}`, { rating: 100, liked: true, status: 'completed' });
    }
    await as(leaver).post('/v1/me/backlog', { mediaId: other });
    await as(leaver).put(`/v1/me/media/${other}`, { rating: 50 });
    expect((await statsOf(film)).ratingCount).toBe(2);
    expect(await statsOf(other)).toMatchObject({ ratingCount: 1, backlogCount: 1 });

    const del = await as(leaver).post('/v1/me/delete', { password: leaver.password });
    expect(del.statusCode).toBe(202);
    await sql(`UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`, [
      leaver.id,
    ]);
    expect(await ctx().app.services.users.purgeDueAccounts()).toBeGreaterThanOrEqual(1);

    expect(await statsOf(film)).toMatchObject({ ratingCount: 1, completedCount: 1, likeCount: 1 });
    expect((await statsOf(film)).histogram[9]).toBe(1);
    expect(await statsOf(other)).toMatchObject({ ratingCount: 0, backlogCount: 0 });
    expect(await sql('SELECT 1 FROM user_media WHERE user_id = $1', [leaver.id])).toHaveLength(0);
    expect(await reconcile()).toMatchObject({ stats: 0 });
  });
});
