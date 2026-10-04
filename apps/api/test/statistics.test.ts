import type { Stats } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

const today = new Date().toISOString().slice(0, 10);
const thisYear = today.slice(0, 4);
const thisMonth = today.slice(0, 7);

async function statsOf(
  viewer: SignedUpUser | null,
  owner: SignedUpUser,
  query = '',
): Promise<Stats> {
  const res = await as(viewer).get(`/v1/users/${owner.username}/stats${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Stats>();
}
const statsRaw = (viewer: SignedUpUser | null, owner: SignedUpUser, query = '') =>
  as(viewer).get(`/v1/users/${owner.username}/stats${query}`);

const track = async (user: SignedUpUser, mediaId: string, body: Record<string, unknown>) => {
  const res = await as(user).put(`/v1/me/media/${mediaId}`, body);
  expect(res.statusCode, res.body).toBe(200);
};
const watch = (user: SignedUpUser, mediaId: string) =>
  track(user, mediaId, { status: 'completed' });
const rate = (user: SignedUpUser, mediaId: string, rating: number | null) =>
  track(user, mediaId, { rating });
const log = async (user: SignedUpUser, mediaId: string, body: Record<string, unknown> = {}) => {
  const res = await as(user).post('/v1/me/diary', { mediaId, ...body });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ entry: { id: string } }>().entry.id;
};

/** The stored rows equal a fresh recompute, and the baseline is still valid. */
async function exact(user: SignedUpUser) {
  const [row] = await sql<{ ok: boolean }>(
    'SELECT stats_checked_at IS NOT NULL AS ok FROM user_stats WHERE user_id = $1',
    [user.id],
  );
  expect(row?.ok, 'baseline was cleared by a fault').toBe(true);
  expect(await ctx().app.services.statistics.verify(user.id)).toBe(0);
}

describe('an empty page', () => {
  it('has nothing in it, a full year of zero months and no years', async () => {
    const user = await signup(ctx().app);
    const all = await statsOf(null, user);
    expect(all).toMatchObject({
      username: user.username,
      period: 'all',
      kind: null,
      rank: 'watched',
      years: [],
      overview: {
        works: 0,
        viewings: 0,
        rewatches: 0,
        episodes: 0,
        tracks: 0,
        minutes: 0,
        ratedCount: 0,
        average: null,
      },
      trend: { unit: 'year', points: [] },
      ratings: { count: 0, average: null, histogram: new Array<number>(10).fill(0) },
      now: { watching: 0, paused: 0, dropped: 0, backlog: 0, liked: 0 },
      top: {
        genres: [],
        formats: [],
        directors: [],
        creators: [],
        actors: [],
        artists: [],
        decades: [],
      },
    });
    expect(all.overview.byKind).toEqual([
      { kind: 'film', works: 0, minutes: 0 },
      { kind: 'series', works: 0, minutes: 0 },
      { kind: 'anime', works: 0, minutes: 0 },
      { kind: 'album', works: 0, minutes: 0 },
    ]);

    const year = await statsOf(null, user, `?period=${thisYear}`);
    expect(year.trend.unit).toBe('month');
    expect(year.trend.points).toHaveLength(12);
    expect(year.trend.points[0]).toEqual({ at: `${thisYear}-01`, titles: 0, parts: 0, minutes: 0 });
    expect(year.now).toBeNull();
    await exact(user);
  });

  it('starts every new account with a valid baseline', async () => {
    const user = await signup(ctx().app);
    const [row] = await sql<{ at: string | null }>(
      'SELECT stats_checked_at::text AS at FROM user_stats WHERE user_id = $1',
      [user.id],
    );
    expect(row?.at).not.toBeNull();
  });

  it('answers 404 for nobody, and 400 for bad parameters', async () => {
    const user = await signup(ctx().app);
    expect((await as(null).get('/v1/users/nobody_here_1/stats')).statusCode).toBe(404);
    for (const query of [
      '?period=abc',
      '?period=1800',
      '?period=2101',
      '?period=20255',
      '?kind=song',
      '?kind=season',
      '?limit=0',
      '?limit=26',
      '?limit=x',
      '?rank=best',
    ]) {
      expect((await statsRaw(null, user, query)).statusCode, query).toBe(400);
    }
    expect((await statsRaw(null, user, '?period=1900&limit=25&rank=rating')).statusCode).toBe(200);
  });
});

describe('what counts', () => {
  it('counts a film marked watched: title, hours, genres, people, decade, today', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ releaseYear: 1994, runtime: 120 });
    await works.tag(film, 'drama', 'thriller', 'documentary');
    const director = await works.person('Dana Director');
    await works.credit(film, director, 'director');
    const cast = [];
    for (let place = 0; place < 7; place += 1) {
      const person = await works.person(`Actor ${place}`);
      cast.push(person);
      await works.credit(film, person, 'cast', place);
    }
    // Not counted: a producer.
    await works.credit(film, await works.person('Pat Producer'), 'producer');
    await watch(user, film);

    const all = await statsOf(null, user);
    expect(all.overview).toMatchObject({
      works: 1,
      viewings: 1,
      rewatches: 0,
      minutes: 120,
      episodes: 0,
      tracks: 0,
    });
    expect(all.overview.byKind[0]).toEqual({ kind: 'film', works: 1, minutes: 120 });
    expect(all.years).toEqual([thisYear]);
    expect(all.top.genres.map((entry) => entry.slug).sort()).toEqual(['drama', 'thriller']);
    expect(all.top.formats.map((entry) => entry.slug)).toEqual(['documentary']);
    expect(all.top.directors).toMatchObject([
      { label: 'Dana Director', works: 1, domain: 'screen', ratedCount: 0, average: null },
    ]);
    // Only the first five billed are actors.
    expect(all.top.actors.map((entry) => entry.label).sort()).toEqual([
      'Actor 0',
      'Actor 1',
      'Actor 2',
      'Actor 3',
      'Actor 4',
    ]);
    expect(all.top.decades).toMatchObject([{ key: '1990', label: '1990s', works: 1 }]);
    expect(all.trend).toEqual({
      unit: 'year',
      points: [{ at: thisYear, titles: 1, parts: 0, minutes: 120 }],
    });

    const year = await statsOf(null, user, `?period=${thisYear}`);
    const month = year.trend.points.find((point) => point.at === thisMonth);
    expect(month).toEqual({ at: thisMonth, titles: 1, parts: 0, minutes: 120 });
    expect(year.overview.works).toBe(1);
    expect(year.top.genres).toHaveLength(2);
    await exact(user);
  });

  it('counts a rated work as seen, moves it with the rating, and drops it when the rating goes', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ runtime: 90 });
    await rate(user, film, 80);
    let result = await statsOf(null, user);
    expect(result.overview).toMatchObject({
      works: 1,
      viewings: 1,
      minutes: 90,
      ratedCount: 1,
      average: 4,
    });
    expect(result.ratings).toEqual({
      count: 1,
      average: 4,
      histogram: [0, 0, 0, 0, 0, 0, 0, 1, 0, 0],
    });

    await rate(user, film, 100);
    result = await statsOf(null, user);
    expect(result.ratings?.histogram).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(result.ratings?.average).toBe(5);

    await rate(user, film, 10);
    result = await statsOf(null, user);
    expect(result.ratings?.histogram[0]).toBe(1);
    expect(result.ratings?.average).toBe(0.5);

    await rate(user, film, null);
    result = await statsOf(null, user);
    expect(result.overview).toMatchObject({ works: 0, viewings: 0, minutes: 0 });
    expect(result.years).toEqual([]);
    await exact(user);
  });

  it('keeps a watched work when its rating goes, and averages half stars', async () => {
    const user = await signup(ctx().app);
    const [a, b] = [await works.film(), await works.film()];
    await watch(user, a);
    await rate(user, a, 90);
    await rate(user, b, 70);
    const result = await statsOf(null, user);
    expect(result.overview).toMatchObject({ works: 2, ratedCount: 2, average: 4 });
    await rate(user, a, null);
    const after = await statsOf(null, user);
    expect(after.overview).toMatchObject({ works: 2, ratedCount: 1, average: 3.5 });
    await exact(user);
  });

  it('dates a viewing by its diary entry, which replaces the day it was marked', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ runtime: 100 });
    await watch(user, film);
    expect((await statsOf(null, user)).years).toEqual([thisYear]);

    await log(user, film, { consumedOn: '2021-03-14' });
    const result = await statsOf(null, user);
    expect(result.years).toEqual(['2021']);
    expect(result.overview).toMatchObject({ works: 1, viewings: 1, minutes: 100 });
    expect((await statsOf(null, user, `?period=${thisYear}`)).overview.works).toBe(0);
    const year = await statsOf(null, user, '?period=2021');
    expect(year.overview).toMatchObject({ works: 1, viewings: 1, minutes: 100 });
    expect(year.trend.points.find((point) => point.at === '2021-03')).toEqual({
      at: '2021-03',
      titles: 1,
      parts: 0,
      minutes: 100,
    });
    await exact(user);
  });

  it('counts rewatches as viewings of one work, per year and in all', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ runtime: 100, releaseYear: 1980 });
    await works.tag(film, 'comedy');
    await log(user, film, { consumedOn: '2022-02-01' });
    await log(user, film, { consumedOn: '2022-11-20' });
    const third = await log(user, film, { consumedOn: '2024-06-06' });

    const all = await statsOf(null, user);
    expect(all.overview).toMatchObject({ works: 1, viewings: 3, rewatches: 2, minutes: 300 });
    expect(all.top.genres).toMatchObject([{ slug: 'comedy', works: 1 }]);
    expect(all.years).toEqual(['2024', '2022']);
    expect(all.trend.points.map((point) => [point.at, point.titles])).toEqual([
      ['2022', 2],
      ['2023', 0],
      ['2024', 1],
    ]);
    const y2022 = await statsOf(null, user, '?period=2022');
    expect(y2022.overview).toMatchObject({ works: 1, viewings: 2, rewatches: 1, minutes: 200 });
    expect(y2022.top.genres).toMatchObject([{ works: 1 }]);
    expect((await statsOf(null, user, '?period=2023')).overview.works).toBe(0);

    // Moving an entry to another year moves its viewing.
    const moved = await as(user).patch(`/v1/me/diary/${third}`, { consumedOn: '2022-12-31' });
    expect(moved.statusCode, moved.body).toBe(200);
    expect((await statsOf(null, user, '?period=2022')).overview.viewings).toBe(3);
    expect((await statsOf(null, user)).years).toEqual(['2022']);

    // Deleting entries removes viewings; the work stays watched while its status is set.
    expect((await as(user).del(`/v1/me/diary/${third}`)).statusCode).toBe(204);
    expect((await statsOf(null, user, '?period=2022')).overview.viewings).toBe(2);
    await exact(user);
  });

  it('keeps logged history when the status is cleared (a log is a log)', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ runtime: 60 });
    await log(user, film, { consumedOn: '2020-01-15' });
    await track(user, film, { status: null });
    const result = await statsOf(null, user);
    expect(result.overview).toMatchObject({ works: 1, viewings: 1, minutes: 60 });
    await exact(user);
  });

  it('ignores seasons, liked-only works, queued works and unfinished series', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ runtime: 100 });
    const queued = await works.film({ runtime: 100 });
    const show = await works.series([3, 3], { episodeRuntime: 40 });
    await track(user, film, { liked: true });
    expect((await as(user).post('/v1/me/backlog', { mediaId: queued })).statusCode).toBe(201);
    await track(user, show.series, { status: 'in_progress' });
    await track(user, show.seasons[0]!, { status: 'in_progress' });
    const result = await statsOf(null, user);
    expect(result.overview).toMatchObject({ works: 0, viewings: 0, episodes: 0, minutes: 0 });
    expect(result.now).toMatchObject({ watching: 1, backlog: 1, liked: 1 });
    await exact(user);
  });

  it('leaves out works that are adult or merged away once rebuilt', async () => {
    const user = await signup(ctx().app);
    const [kept, adult] = [await works.film({ runtime: 50 }), await works.film({ runtime: 50 })];
    await watch(user, kept);
    await watch(user, adult);
    await sql('UPDATE media SET is_adult = true WHERE id = $1', [adult]);
    expect(await ctx().app.services.statistics.verify(user.id)).toBeGreaterThan(0);
    await ctx().app.services.statistics.recompute(user.id);
    expect((await statsOf(null, user)).overview).toMatchObject({ works: 1, minutes: 50 });
    await exact(user);
  });
});

describe('categories and the kind filter', () => {
  it('keeps anime apart from films and series, and narrows every figure to a kind', async () => {
    const user = await signup(ctx().app);
    const film = await works.film({ runtime: 100 });
    const animeFilm = await works.film({ runtime: 80 });
    await works.tag(film, 'drama');
    await works.tag(animeFilm, 'anime', 'drama');
    const animeShow = await works.series([2], { episodeRuntime: 24, releaseYear: 2005 });
    await works.tag(animeShow.series, 'anime');
    await watch(user, film);
    await watch(user, animeFilm);
    await watch(user, animeShow.series);

    const all = await statsOf(null, user);
    expect(all.overview).toMatchObject({
      works: 3,
      viewings: 3,
      episodes: 2,
      minutes: 100 + 80 + 48,
    });
    expect(all.overview.byKind).toEqual([
      { kind: 'film', works: 1, minutes: 100 },
      { kind: 'series', works: 0, minutes: 0 },
      { kind: 'anime', works: 2, minutes: 80 + 48 },
      { kind: 'album', works: 0, minutes: 0 },
    ]);
    expect(all.top.genres).toMatchObject([{ slug: 'drama', works: 2 }]);

    const films = await statsOf(null, user, '?kind=film');
    expect(films.kind).toBe('film');
    expect(films.overview).toMatchObject({ works: 1, viewings: 1, episodes: 0, minutes: 100 });
    expect(films.top.genres).toMatchObject([{ slug: 'drama', works: 1 }]);
    expect(films.top.decades.map((entry) => entry.works)).toEqual([1]);

    const anime = await statsOf(null, user, '?kind=anime');
    expect(anime.overview).toMatchObject({ works: 2, viewings: 2, episodes: 2, minutes: 128 });
    expect(anime.top.formats.map((entry) => entry.slug)).toEqual(['anime']);
    expect(anime.trend.points[0]).toMatchObject({ titles: 2, parts: 2, minutes: 128 });

    const none = await statsOf(null, user, '?kind=album');
    expect(none.overview).toMatchObject({ works: 0, minutes: 0 });
    // The split by kind ignores the filter.
    expect(none.overview.byKind[0]).toEqual({ kind: 'film', works: 1, minutes: 100 });
    await exact(user);
  });

  it('counts an album by its length, else by its tracks, and tracks only as parts', async () => {
    const user = await signup(ctx().app);
    const long = await works.album(3, { durationMs: 40 * 60_000, trackMs: 5 * 60_000 });
    const short = await works.album(3, { trackMs: 10 * 60_000 });
    const artist = await works.person('Ann Artist');
    await works.credit(long.album, artist, 'artist');
    await works.credit(short.album, artist, 'artist');
    await works.tag(long.album, 'jazz');
    await watch(user, long.album);
    await watch(user, short.album);
    await watch(user, long.tracks[0]!);

    const result = await statsOf(null, user);
    expect(result.overview).toMatchObject({
      works: 2,
      viewings: 2,
      tracks: 1,
      episodes: 0,
      minutes: 40 + 30,
    });
    expect(result.overview.byKind[3]).toEqual({ kind: 'album', works: 2, minutes: 70 });
    expect(result.top.artists).toMatchObject([{ label: 'Ann Artist', works: 2, domain: 'music' }]);
    expect(result.top.genres).toMatchObject([{ slug: 'jazz', works: 1 }]);
    await exact(user);
  });
});

describe('series and episodes', () => {
  it('counts watched episodes as parts and hours before the series is finished', async () => {
    const user = await signup(ctx().app);
    const show = await works.series([4, 4], { episodeRuntime: 45, runtime: 40 });
    await works.tag(show.series, 'drama');
    for (const episode of show.episodes[0]!.slice(0, 3)) await watch(user, episode);

    let result = await statsOf(null, user);
    expect(result.overview).toMatchObject({ works: 0, viewings: 0, episodes: 3, minutes: 135 });
    expect(result.overview.byKind[1]).toEqual({ kind: 'series', works: 0, minutes: 135 });
    expect(result.top.genres).toEqual([]);
    expect(result.trend.points[0]).toMatchObject({ titles: 0, parts: 3, minutes: 135 });
    expect(result.now?.watching).toBe(1);

    await track(user, show.series, { status: 'completed' });
    result = await statsOf(null, user);
    expect(result.overview).toMatchObject({ works: 1, viewings: 1, episodes: 8, minutes: 360 });
    expect(result.top.genres).toMatchObject([{ slug: 'drama', works: 1 }]);
    expect(result.now?.watching).toBe(0);
    await exact(user);

    // Clearing the series takes everything back.
    await track(user, show.series, { status: null });
    result = await statsOf(null, user);
    expect(result.overview).toMatchObject({ works: 0, viewings: 0, episodes: 0, minutes: 0 });
    expect(result.years).toEqual([]);
    await exact(user);
  });

  it("uses the series' usual runtime for episodes without one, counts specials, skips unaired", async () => {
    const user = await signup(ctx().app);
    const show = await works.series([3], { runtime: 30, specials: 2, unaired: 1 });
    await track(user, show.series, { status: 'completed' });
    await watch(user, show.specials[0]!);
    const result = await statsOf(null, user);
    // 2 aired episodes + 1 special, 30 minutes each (the unaired episode is not marked).
    expect(result.overview).toMatchObject({ works: 1, episodes: 3, minutes: 90 });
    await exact(user);
  });

  it('puts a series that is rated but unfinished among the works, with no hours of its own', async () => {
    const user = await signup(ctx().app);
    const show = await works.series([2], { episodeRuntime: 20 });
    await rate(user, show.series, 80);
    const result = await statsOf(null, user);
    expect(result.overview).toMatchObject({ works: 1, viewings: 1, episodes: 0, minutes: 0 });
    expect(result.ratings?.average).toBe(4);
    await exact(user);
  });
});

describe('the lists', () => {
  it('ranks by works, then average rating, and by rating only from three rated works', async () => {
    const user = await signup(ctx().app);
    const [a, b, c, d, x, y] = [
      await works.person('Dir A'),
      await works.person('Dir B'),
      await works.person('Dir C'),
      await works.person('Dir D'),
      await works.person('Dir X'),
      await works.person('Dir Y'),
    ];
    const film = async (director: string, rating: number | null) => {
      const id = await works.film({ runtime: 100 });
      await works.credit(id, director, 'director');
      await watch(user, id);
      if (rating !== null) await rate(user, id, rating);
    };
    for (const rating of [100, 80, 60]) await film(a, rating); // 3 rated, average 4.0
    for (const rating of [100, 100]) await film(b, rating); //    2 rated, average 5.0
    await film(c, null); //                                        1, unrated
    for (const rating of [100, 100, 100]) await film(d, rating); // 3 rated, average 5.0
    await film(x, 100); //                                         1 rated 5.0
    await film(y, 40); //                                          1 rated 2.0

    const byCount = await statsOf(null, user, '?limit=25');
    expect(byCount.top.directors.map((entry) => entry.label)).toEqual([
      // three works: D (5.0) before A (4.0); two: B; one: X (5.0), Y (2.0), C (unrated)
      'Dir D',
      'Dir A',
      'Dir B',
      'Dir X',
      'Dir Y',
      'Dir C',
    ]);
    expect(byCount.top.directors[1]).toMatchObject({ works: 3, ratedCount: 3, average: 4 });
    expect(byCount.top.directors[5]).toMatchObject({ works: 1, ratedCount: 0, average: null });

    const byRating = await statsOf(null, user, '?rank=rating&limit=25');
    expect(byRating.rank).toBe('rating');
    expect(byRating.top.directors.map((entry) => entry.label)).toEqual(['Dir D', 'Dir A']);

    const one = await statsOf(null, user, '?limit=1');
    expect(one.top.directors.map((entry) => entry.label)).toEqual(['Dir D']);
    await exact(user);
  });

  it('lists decades from the oldest and years newest first', async () => {
    const user = await signup(ctx().app);
    for (const year of [1999, 1975, 1976, 2010, 1984]) {
      await watch(user, await works.film({ releaseYear: year }));
    }
    const result = await statsOf(null, user);
    expect(result.top.decades.map((entry) => [entry.key, entry.works])).toEqual([
      ['1970', 2],
      ['1980', 1],
      ['1990', 1],
      ['2010', 1],
    ]);
    expect(result.top.decades[0]?.label).toBe('1970s');
  });

  it('counts a person once per work however many credits they hold on it', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const person = await works.person('Multi Credit');
    await works.credit(film, person, 'director');
    await sql(
      `INSERT INTO media_credits (media_id, person_id, role, position, source, character_name)
       VALUES ($1, $2, 'cast', 0, 'test', 'One'), ($1, $2, 'cast', 1, 'test', 'Two')`,
      [film, person],
    );
    await watch(user, film);
    const result = await statsOf(null, user);
    expect(result.top.directors).toMatchObject([{ works: 1 }]);
    expect(result.top.actors).toMatchObject([{ works: 1 }]);
  });

  it('skips people who were merged away', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const person = await works.person('Merged Away');
    await works.credit(film, person, 'director');
    await watch(user, film);
    await sql('UPDATE people SET merged_into_id = $1 WHERE id = $2', [
      await works.person('Survivor'),
      person,
    ]);
    expect((await statsOf(null, user)).top.directors).toEqual([]);
  });
});

describe('the current state', () => {
  it('counts what is in progress, on hold, dropped, queued and liked — for all time only', async () => {
    const user = await signup(ctx().app);
    const [a, b, c] = [await works.series([2]), await works.series([2]), await works.series([2])];
    await track(user, a.series, { status: 'in_progress' });
    await track(user, b.series, { status: 'paused' });
    await track(user, c.series, { status: 'dropped' });
    const film = await works.film();
    await track(user, film, { liked: true });
    await track(user, a.series, { liked: true });
    for (const id of [await works.film(), await works.film()]) {
      expect((await as(user).post('/v1/me/backlog', { mediaId: id })).statusCode).toBe(201);
    }
    const result = await statsOf(null, user);
    expect(result.now).toEqual({ watching: 1, paused: 1, dropped: 1, backlog: 2, liked: 2 });
    expect((await statsOf(null, user, `?period=${thisYear}`)).now).toBeNull();

    // Watching it takes a film off the backlog.
    const queued = await works.film();
    await as(user).post('/v1/me/backlog', { mediaId: queued });
    await watch(user, queued);
    expect((await statsOf(null, user)).now?.backlog).toBe(2);
    await track(user, a.series, { liked: false });
    await track(user, a.series, { status: null });
    expect((await statsOf(null, user)).now).toMatchObject({ watching: 0, liked: 1 });
    await exact(user);
  });
});

describe('who may see them', () => {
  it('follows the diary setting: private, followers only, public — and 404 is indistinguishable', async () => {
    const [owner, stranger, follower] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await watch(owner, await works.film({ runtime: 100 }));
    await as(follower).post(`/v1/users/${owner.username}/follow`);

    expect((await statsRaw(null, owner)).statusCode).toBe(200);
    await as(owner).patch('/v1/me/settings', { diaryVisibility: 'followers' });
    expect((await statsRaw(null, owner)).statusCode).toBe(404);
    expect((await statsRaw(stranger, owner)).statusCode).toBe(404);
    expect((await statsRaw(follower, owner)).statusCode).toBe(200);
    expect((await statsRaw(owner, owner)).statusCode).toBe(200);

    await as(owner).patch('/v1/me/settings', { diaryVisibility: 'private' });
    expect((await statsRaw(follower, owner)).statusCode).toBe(404);
    expect((await statsRaw(owner, owner)).statusCode).toBe(200);
    const missing = await as(stranger).get('/v1/users/nobody_here_2/stats');
    const hidden = await statsRaw(stranger, owner);
    expect(hidden.statusCode).toBe(missing.statusCode);
    expect((hidden.json() as { error: unknown }).error).toMatchObject({
      code: 'not_found',
      message: 'No such user',
    });
    expect((missing.json() as { error: { code: string; message: string } }).error).toMatchObject({
      code: 'not_found',
      message: 'No such user',
    });
  });

  it('hides every rating figure when ratings are private, and never orders by them', async () => {
    const [owner, stranger] = [await signup(ctx().app), await signup(ctx().app)];
    const [x, y] = [await works.person('Blind X'), await works.person('Blind Y')];
    const fx = await works.film({ runtime: 100 });
    const fy = await works.film({ runtime: 100 });
    await works.credit(fx, x, 'director');
    await works.credit(fy, y, 'director');
    await works.tag(fx, 'drama');
    await rate(owner, fx, 100);
    await rate(owner, fy, 20);
    await track(owner, fx, { liked: true });
    await as(owner).patch('/v1/me/settings', { ratingsVisibility: 'private' });

    const seen = await statsOf(stranger, owner, '?rank=rating');
    expect(seen.rank).toBe('watched');
    expect(seen.ratings).toBeNull();
    expect(seen.overview).toMatchObject({ works: 2, ratedCount: null, average: null });
    expect(seen.now?.liked).toBeNull();
    for (const entry of [...seen.top.directors, ...seen.top.genres, ...seen.top.decades]) {
      expect(entry.ratedCount).toBeNull();
      expect(entry.average).toBeNull();
    }
    const raw = JSON.stringify(seen);
    expect(raw).not.toContain('"histogram"');

    // The order of equal lists does not depend on ratings the viewer may not see.
    const before = seen.top.directors.map((entry) => entry.label);
    await rate(owner, fx, 20);
    await rate(owner, fy, 100);
    const after = (await statsOf(stranger, owner)).top.directors.map((entry) => entry.label);
    expect(after).toEqual(before);

    // The owner sees all of it.
    const mine = await statsOf(owner, owner);
    expect(mine.ratings?.count).toBe(2);
    expect(mine.overview.average).toBe(3);
  });

  it('shows the ratings to those who may see them, and the backlog size by its own setting', async () => {
    const [owner, stranger] = [await signup(ctx().app), await signup(ctx().app)];
    await rate(owner, await works.film(), 80);
    await as(owner).post('/v1/me/backlog', { mediaId: await works.film() });
    await as(owner).patch('/v1/me/settings', { backlogVisibility: 'private' });
    const seen = await statsOf(stranger, owner);
    expect(seen.ratings).toMatchObject({ count: 1, average: 4 });
    expect(seen.now).toMatchObject({ backlog: null, liked: 0 });
    expect((await statsOf(owner, owner)).now?.backlog).toBe(1);
  });

  it('is hidden by blocks in both directions and by private accounts', async () => {
    const [owner, blocked, blocker, stranger, follower] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await watch(owner, await works.film());
    await as(owner).post(`/v1/users/${blocked.username}/block`);
    await as(blocker).post(`/v1/users/${owner.username}/block`);
    expect((await statsRaw(blocked, owner)).statusCode).toBe(404);
    expect((await statsRaw(blocker, owner)).statusCode).toBe(404);

    await as(follower).post(`/v1/users/${owner.username}/follow`);
    await as(owner).patch('/v1/me/settings', { requireFollowApproval: true });
    expect((await statsRaw(stranger, owner)).statusCode).toBe(404);
    expect((await statsRaw(null, owner)).statusCode).toBe(404);
    expect((await statsRaw(owner, owner)).statusCode).toBe(200);
  });

  it('disappears with a deactivated account and is erased with a deleted one', async () => {
    const user = await signup(ctx().app);
    await watch(user, await works.film());
    await sql("UPDATE users SET status = 'deactivated' WHERE id = $1", [user.id]);
    expect((await statsRaw(null, user)).statusCode).toBe(404);
    await sql("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    expect((await statsRaw(null, user)).statusCode).toBe(200);
    await sql('DELETE FROM users WHERE id = $1', [user.id]);
    for (const table of ['user_feature_stats', 'user_period_stats', 'user_stats']) {
      const [row] = await sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`,
        [user.id],
      );
      expect(row?.n, table).toBe(0);
    }
  });
});
