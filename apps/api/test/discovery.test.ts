import type {
  ExploreLists,
  ExploreReviews,
  ExploreWorks,
  List,
  MediaSummary,
  Page,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

let counter = 0;
const word = (prefix = 'dv') => `${prefix}${++counter}x${process.pid % 1000}`;

const film = (title: string, releaseYear = 2000) => works.film({ title, releaseYear });
const rate = async (user: SignedUpUser, mediaId: string, rating: number) =>
  expect((await as(user).put(`/v1/me/media/${mediaId}`, { rating })).statusCode).toBe(200);
const log = async (user: SignedUpUser, mediaId: string, consumedOn?: string) =>
  expect(
    (await as(user).post('/v1/me/diary', { mediaId, ...(consumedOn ? { consumedOn } : {}) }))
      .statusCode,
  ).toBe(201);
const queue = async (user: SignedUpUser, mediaId: string) =>
  expect((await as(user).post('/v1/me/backlog', { mediaId })).statusCode).toBe(201);
const refresh = () => ctx().app.services.discovery.refreshScores();

const shelf = async (
  user: SignedUpUser | null,
  section: string,
  query = '',
): Promise<ExploreWorks> => {
  const res = await as(user).get(`/v1/explore/${section}?limit=24${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<ExploreWorks>();
};
const ids = (result: ExploreWorks) => result.items.map((item) => item.media.id);
const score = async (mediaId: string) =>
  (
    await sql<{
      popularity_score: number;
      acclaim_score: number;
      gem_score: number;
      trending_score: number;
    }>(
      `SELECT popularity_score, acclaim_score, gem_score, trending_score FROM media_stats WHERE media_id = $1`,
      [mediaId],
    )
  )[0]!;

/** Gives a work `n` ratings of `rating` from fresh accounts. */
async function ratedBy(mediaId: string, n: number, rating: number) {
  const people: SignedUpUser[] = [];
  for (let index = 0; index < n; index++) {
    const user = await signup(ctx().app);
    await rate(user, mediaId, rating);
    people.push(user);
  }
  return people;
}

describe('scores', () => {
  it('weighs engagement into popularity', async () => {
    const id = await film(word());
    const a = await signup(ctx().app);
    await rate(a, id, 80); // rating 2
    await log(a, id); // completed 3
    await queue(await signup(ctx().app), id); // backlog 1
    await refresh();
    expect((await score(id)).popularity_score).toBe(2 + 3 + 1);
  });

  it('shrinks the average toward the prior, so one 100 does not beat many 90s', async () => {
    const lone = await film(word());
    const loved = await film(word());
    await ratedBy(lone, 1, 100);
    await ratedBy(loved, 12, 90);
    await refresh();
    const [a, b] = [await score(lone), await score(loved)];
    expect(a.acclaim_score).toBeCloseTo((100 + 560) / 9, 6);
    expect(b.acclaim_score).toBeCloseTo((12 * 90 + 560) / 20, 6);
    expect(b.acclaim_score).toBeGreaterThan(a.acclaim_score);
    // A work nobody rated sits on the prior.
    const unrated = await film(word());
    await refresh();
    expect((await score(unrated)).acclaim_score).toBe(70);
  });

  it('is idempotent and only touches what changed', async () => {
    const id = await film(word());
    await ratedBy(id, 2, 70);
    expect((await refresh()).scores).toBeGreaterThan(0);
    expect((await refresh()).scores).toBe(0);
  });

  it('keeps ratings and counts from the tracking path untouched', async () => {
    const id = await film(word());
    await ratedBy(id, 3, 60);
    await refresh();
    await ctx().app.services.tracking.reconcile();
    expect((await score(id)).popularity_score).toBe(6);
    const [row] = await sql<{ rating_count: number }>(
      `SELECT rating_count FROM media_stats WHERE media_id = $1`,
      [id],
    );
    expect(row!.rating_count).toBe(3);
  });

  it('gives every top-level work a stats row from the moment it exists', async () => {
    const id = await film(word());
    const { album, tracks } = await works.album(2);
    const rows = await sql<{ media_id: string }>(
      `SELECT media_id FROM media_stats WHERE media_id = ANY($1::uuid[])`,
      [[id, album, ...tracks]],
    );
    expect(new Set(rows.map((row) => row.media_id))).toEqual(new Set([id, album]));
  });
});

describe('trending', () => {
  it('counts recent events, newer ones more, and rolls episodes up to their series', async () => {
    const hot = await film(word());
    const warm = await film(word());
    const cold = await film(word());
    const series = await works.series([2, 2]);
    const a = await signup(ctx().app);
    await log(a, hot);
    await rate(a, hot, 80);
    await log(a, warm);
    await log(a, series.episodes[0]![0]!);
    await refresh();
    const [h, w, c, s] = [
      await score(hot),
      await score(warm),
      await score(cold),
      await score(series.series),
    ];
    expect(h.trending_score).toBeGreaterThan(w.trending_score);
    expect(w.trending_score).toBeGreaterThan(0);
    expect(c.trending_score).toBe(0);
    expect(s.trending_score).toBeGreaterThan(0);
    // 3 (log) + 2 (rating), no decay yet.
    expect(h.trending_score).toBeCloseTo(5, 1);
  });

  it('halves an event every three days and forgets what is older than two weeks', async () => {
    const id = await film(word());
    const user = await signup(ctx().app);
    await log(user, id);
    await sql(
      `UPDATE diary_entries SET created_at = now() - interval '3 days' WHERE media_id = $1`,
      [id],
    );
    await refresh();
    expect((await score(id)).trending_score).toBeCloseTo(1.5, 1);
    await sql(
      `UPDATE diary_entries SET created_at = now() - interval '15 days' WHERE media_id = $1`,
      [id],
    );
    await refresh();
    expect((await score(id)).trending_score).toBe(0);
  });

  it('ignores imported history and banned accounts', async () => {
    const imported = await film(word());
    const banned = await film(word());
    const user = await signup(ctx().app);
    await log(user, imported);
    await sql(`UPDATE diary_entries SET source = 'import' WHERE media_id = $1`, [imported]);
    const troll = await signup(ctx().app);
    await log(troll, banned);
    await sql(`UPDATE users SET status = 'banned' WHERE id = $1`, [troll.id]);
    await refresh();
    expect((await score(imported)).trending_score).toBe(0);
    expect((await score(banned)).trending_score).toBe(0);
  });

  it('counts reviews and queued works, and clears a work whose events went away', async () => {
    const reviewed = await film(word());
    const queued = await film(word());
    const user = await signup(ctx().app);
    expect(
      (await as(user).post('/v1/reviews', { mediaId: reviewed, body: 'Great.' })).statusCode,
    ).toBe(201);
    await queue(user, queued);
    await refresh();
    expect((await score(reviewed)).trending_score).toBeCloseTo(4, 1);
    expect((await score(queued)).trending_score).toBeCloseTo(1, 1);

    await sql(`DELETE FROM backlog_items WHERE media_id = $1`, [queued]);
    await refresh();
    expect((await score(queued)).trending_score).toBe(0);
  });
});

describe('explore — shelves of works', () => {
  it('trending lists what is trending, hottest first, and only top-level works', async () => {
    const a = await film(word());
    const b = await film(word());
    const user = await signup(ctx().app);
    await log(user, a);
    await log(user, b);
    await rate(user, b, 100);
    await refresh();
    const result = await shelf(null, 'trending');
    const found = ids(result);
    expect(found.indexOf(b)).toBeLessThan(found.indexOf(a));
    expect(found).toContain(a);
    expect(result.section).toBe('trending');
    expect(result.items.every((item) => item.media.kind !== 'episode')).toBe(true);
  });

  it('popular lists by engagement', async () => {
    const quiet = await film(word());
    const busy = await film(word());
    await ratedBy(quiet, 1, 80);
    await ratedBy(busy, 4, 80);
    await refresh();
    const found = ids(await shelf(null, 'popular'));
    expect(found.indexOf(busy)).toBeLessThan(found.indexOf(quiet));
  });

  it('acclaimed needs three ratings; hidden gems are loved but little seen', async () => {
    const few = await film(word());
    const gem = await film(word());
    const hit = await film(word());
    const meh = await film(word());
    await ratedBy(few, 2, 100);
    await ratedBy(gem, 3, 90);
    const crowd = await ratedBy(hit, 30, 90);
    await ratedBy(meh, 3, 20);
    await Promise.all(crowd.slice(0, 10).map((user) => log(user, hit)));
    await refresh();

    const acclaimed = ids(await shelf(null, 'acclaimed'));
    expect(acclaimed).not.toContain(few);
    expect(acclaimed.indexOf(hit)).toBeLessThan(acclaimed.indexOf(gem));
    expect(acclaimed).toContain(meh);

    const gems = ids(await shelf(null, 'gems'));
    expect(gems).not.toContain(few);
    expect(gems).not.toContain(meh);
    expect(gems.indexOf(gem)).toBeLessThan(gems.indexOf(hit));
  });

  it('new releases are the last weeks, released, the most engaged first', async () => {
    const recentQuiet = await film(word());
    const recentBusy = await film(word());
    const old = await film(word());
    const upcoming = await film(word());
    const yearOnly = await film(word());
    await sql(`UPDATE media SET release_date = current_date - 5 WHERE id = $1`, [recentQuiet]);
    await sql(`UPDATE media SET release_date = current_date - 20 WHERE id = $1`, [recentBusy]);
    await sql(`UPDATE media SET release_date = current_date - 200 WHERE id = $1`, [old]);
    await sql(`UPDATE media SET release_date = current_date + 10 WHERE id = $1`, [upcoming]);
    await sql(
      `UPDATE media SET release_date = NULL, release_year = extract(year FROM now()) WHERE id = $1`,
      [yearOnly],
    );
    await ratedBy(recentBusy, 2, 80);
    await refresh();
    const found = ids(await shelf(null, 'new'));
    expect(found).toEqual(expect.arrayContaining([recentBusy, recentQuiet]));
    expect(found.indexOf(recentBusy)).toBeLessThan(found.indexOf(recentQuiet));
    for (const absent of [old, upcoming, yearOnly]) expect(found).not.toContain(absent);
  });

  it('narrows by kind and by anime, and leaves out adult and merged works', async () => {
    const f = await film(word());
    const { album } = await works.album(1);
    const animeSeries = await works.series([1]);
    const adult = await film(word());
    const merged = await film(word());
    await sql(
      `INSERT INTO media_genres (media_id, genre_id, source) SELECT $1, id, 'test' FROM genres WHERE slug = 'anime'`,
      [animeSeries.series],
    );
    const fan = await signup(ctx().app);
    for (const id of [f, album, animeSeries.series, adult, merged]) await log(fan, id);
    // They became adult / a duplicate after people had logged them.
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    await sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [merged, f]);
    await refresh();

    const everything = ids(await shelf(null, 'popular'));
    expect(everything).toEqual(expect.arrayContaining([f, album, animeSeries.series]));
    expect(everything).not.toContain(adult);
    expect(everything).not.toContain(merged);

    expect(ids(await shelf(null, 'popular', '&kind=film'))).toContain(f);
    expect(ids(await shelf(null, 'popular', '&kind=film'))).not.toContain(album);
    expect(ids(await shelf(null, 'popular', '&kind=album'))).toEqual(
      expect.arrayContaining([album]),
    );
    const anime = ids(await shelf(null, 'popular', '&kind=anime'));
    expect(anime).toContain(animeSeries.series);
    expect(anime).not.toContain(f);
    expect((await as(null).get('/v1/explore/popular?kind=nope')).statusCode).toBe(400);
    expect((await as(null).get('/v1/explore/popular?limit=99')).statusCode).toBe(400);
    expect((await as(null).get('/v1/explore/nothing')).statusCode).toBe(400);
  });

  it('respects the limit', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 5; index++) await log(user, await film(word()));
    await refresh();
    const res = await as(null).get('/v1/explore/trending?limit=3');
    expect(res.json<ExploreWorks>().items).toHaveLength(3);
  });

  it('shows rating numbers on a card', async () => {
    const id = await film(word());
    await ratedBy(id, 2, 80);
    await refresh();
    const item = (await shelf(null, 'popular')).items.find((entry) => entry.media.id === id)!;
    expect(item).toMatchObject({ ratingAverage: 4, ratingCount: 2, friends: null });
  });
});

describe('explore — popular with people you follow', () => {
  it('needs an account', async () => {
    expect((await as(null).get('/v1/explore/following')).statusCode).toBe(401);
  });

  it('counts the people you follow who rated or logged a work lately', async () => {
    const viewer = await signup(ctx().app);
    const [a, b, c] = await Promise.all([signup(ctx().app), signup(ctx().app), signup(ctx().app)]);
    const shared = await film(word());
    const single = await film(word());
    const stranger = await film(word());
    const series = await works.series([2]);
    for (const friend of [a, b]) {
      await sql(
        `INSERT INTO follows (follower_id, followee_id, status) VALUES ($1, $2, 'accepted')`,
        [viewer.id, friend.id],
      );
    }
    await rate(a, shared, 80);
    await log(b, shared);
    await log(a, single);
    await log(c, stranger); // not followed
    await log(b, series.episodes[0]![0]!); // an episode counts for the series
    const result = await shelf(viewer, 'following');
    const byId = new Map(result.items.map((item) => [item.media.id, item]));
    expect(byId.get(shared)!.friends!.count).toBe(2);
    expect(
      byId
        .get(shared)!
        .friends!.sample.map((user) => user.id)
        .sort(),
    ).toEqual([a.id, b.id].sort());
    expect(byId.get(single)!.friends!.count).toBe(1);
    expect(byId.get(series.series)!.friends!.count).toBe(1);
    expect(byId.has(stranger)).toBe(false);
    expect(result.items[0]!.media.id).toBe(shared);
  });

  it('leaves out what their settings keep from you, muted people, blocks and old news', async () => {
    const viewer = await signup(ctx().app);
    const [hidesRatings, hidesDiary, muted, blocked, old] = await Promise.all([
      signup(ctx().app),
      signup(ctx().app),
      signup(ctx().app),
      signup(ctx().app),
      signup(ctx().app),
    ]);
    for (const friend of [hidesRatings, hidesDiary, muted, blocked, old]) {
      await sql(
        `INSERT INTO follows (follower_id, followee_id, status) VALUES ($1, $2, 'accepted')`,
        [viewer.id, friend.id],
      );
    }
    await sql(`INSERT INTO user_settings (user_id, ratings_visibility) VALUES ($1, 'private')`, [
      hidesRatings.id,
    ]);
    await sql(`INSERT INTO user_settings (user_id, diary_visibility) VALUES ($1, 'private')`, [
      hidesDiary.id,
    ]);
    await sql(`INSERT INTO mutes (muter_id, muted_id) VALUES ($1, $2)`, [viewer.id, muted.id]);
    const ratedHidden = await film(word());
    const loggedHidden = await film(word());
    const byMuted = await film(word());
    const byBlocked = await film(word());
    const stale = await film(word());
    await rate(hidesRatings, ratedHidden, 80);
    await log(hidesDiary, loggedHidden);
    await log(muted, byMuted);
    await log(blocked, byBlocked);
    await sql(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [
      blocked.id,
      viewer.id,
    ]);
    await log(old, stale, new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10));

    const found = ids(await shelf(viewer, 'following'));
    // Each person's own setting for the section decides: ratings and diary are separate.
    expect(found).not.toContain(loggedHidden);
    expect(found).not.toContain(ratedHidden);
    for (const absent of [byMuted, byBlocked, stale]) expect(found).not.toContain(absent);
  });

  it('narrows by kind', async () => {
    const viewer = await signup(ctx().app);
    const friend = await signup(ctx().app);
    await sql(
      `INSERT INTO follows (follower_id, followee_id, status) VALUES ($1, $2, 'accepted')`,
      [viewer.id, friend.id],
    );
    const f = await film(word());
    const { album } = await works.album(1);
    await log(friend, f);
    await log(friend, album);
    expect(ids(await shelf(viewer, 'following', '&kind=album'))).toEqual([album]);
    expect(ids(await shelf(viewer, 'following', '&kind=film'))).toEqual([f]);
  });
});

describe('explore — lists and reviews', () => {
  const makeList = async (owner: SignedUpUser, title: string, visibility = 'public') => {
    const created = await as(owner).post('/v1/lists', { title, visibility });
    expect(created.statusCode, created.body).toBe(201);
    const list = created.json<List>();
    expect(
      (await as(owner).post(`/v1/lists/${list.id}/items`, { mediaId: await film(word()) }))
        .statusCode,
    ).toBe(201);
    return list;
  };

  it('popular lists: public ones, most liked first, only what the viewer may see', async () => {
    const owner = await signup(ctx().app);
    const fans = await Promise.all([signup(ctx().app), signup(ctx().app), signup(ctx().app)]);
    const liked = await makeList(owner, 'Liked');
    const plain = await makeList(owner, 'Plain');
    const secret = await makeList(owner, 'Secret', 'private');
    const unlisted = await makeList(owner, 'Unlisted', 'unlisted');
    for (const fan of fans) {
      expect((await as(fan).post(`/v1/lists/${liked.id}/like`)).statusCode).toBe(200);
    }
    const res = await as(null).get('/v1/explore/lists?limit=24');
    const found = res.json<ExploreLists>().items.map((list) => list.id);
    expect(found.indexOf(liked.id)).toBeLessThan(found.indexOf(plain.id));
    expect(found).not.toContain(secret.id);
    expect(found).not.toContain(unlisted.id);

    await sql(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [
      owner.id,
      fans[0]!.id,
    ]);
    const blocked = await as(fans[0]!).get('/v1/explore/lists?limit=24');
    expect(blocked.json<ExploreLists>().items.map((list) => list.id)).not.toContain(liked.id);
  });

  it('popular reviews: the month, most liked first, never a spoiler, only visible authors', async () => {
    const author = await signup(ctx().app);
    const quiet = await signup(ctx().app);
    const fans = await Promise.all([signup(ctx().app), signup(ctx().app)]);
    const loved = await as(author).post('/v1/reviews', {
      mediaId: await film(word()),
      body: 'Loved.',
    });
    const plain = await as(quiet).post('/v1/reviews', {
      mediaId: await film(word()),
      body: 'Plain.',
    });
    const spoiler = await as(author).post('/v1/reviews', {
      mediaId: await film(word()),
      body: 'He was dead all along.',
      containsSpoilers: true,
    });
    const old = await as(quiet).post('/v1/reviews', { mediaId: await film(word()), body: 'Old.' });
    for (const fan of fans) {
      for (const review of [loved, spoiler, old]) {
        await as(fan).post(`/v1/reviews/${review.json<{ id: string }>().id}/like`);
      }
    }
    await sql(`UPDATE reviews SET published_at = now() - interval '40 days' WHERE id = $1`, [
      old.json<{ id: string }>().id,
    ]);
    const res = await as(null).get('/v1/explore/reviews?limit=24');
    expect(res.statusCode, res.body).toBe(200);
    const found = res.json<ExploreReviews>().items.map((review) => review.id);
    const [lovedId, plainId, spoilerId, oldId] = [loved, plain, spoiler, old].map(
      (review) => review.json<{ id: string }>().id,
    );
    expect(found.indexOf(lovedId!)).toBeLessThan(found.indexOf(plainId!));
    expect(found).not.toContain(spoilerId);
    expect(found).not.toContain(oldId);

    await sql(`INSERT INTO user_settings (user_id, profile_visibility) VALUES ($1, 'private')`, [
      author.id,
    ]);
    const after = await as(null).get('/v1/explore/reviews?limit=24');
    expect(after.json<ExploreReviews>().items.map((review) => review.id)).not.toContain(lovedId);
  });
});

describe('browse — sorts and decades', () => {
  const sorted = async (query: string) => {
    const pages: MediaSummary[] = [];
    let cursor: string | null = null;
    do {
      const res = await as(null).get(
        `/v1/media?limit=7&${query}${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(res.statusCode, res.body).toBe(200);
      const page: Page<MediaSummary> = res.json();
      pages.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return pages;
  };

  it('pages popular and top-rated orders without repeats or gaps', async () => {
    const group = word('brw');
    const created: string[] = [];
    for (let index = 0; index < 20; index++) {
      const id = await film(`${group} ${index}`, 1971);
      created.push(id);
      // Ties on purpose: a keyset must break them by id.
      await sql(
        `UPDATE media_stats SET popularity_score = $2, rating_count = 5, rating_sum = $3,
                   acclaim_score = $4 WHERE media_id = $1`,
        [id, index % 4, 300 + (index % 3) * 50, 70 + (index % 3)],
      );
    }
    for (const sort of ['popular', 'rating']) {
      const all = await sorted(`kind=film&decade=1970&sort=${sort}`);
      const mine = all.filter((item) => item.title.startsWith(group));
      expect(mine.map((item) => item.id).sort()).toEqual([...created].sort());
      expect(new Set(all.map((item) => item.id)).size).toBe(all.length);
    }
    const popular = (await sorted('kind=film&decade=1970&sort=popular')).filter((i) =>
      i.title.startsWith(group),
    );
    const scores = await sql<{ id: string; s: number }>(
      `SELECT media_id AS id, popularity_score AS s FROM media_stats WHERE media_id = ANY($1::uuid[])`,
      [created],
    );
    const byId = new Map(scores.map((row) => [row.id, row.s]));
    const seen = popular.map((item) => byId.get(item.id)!);
    expect(seen).toEqual([...seen].sort((a, b) => b - a));
  });

  it('filters by decade, and newest stays the default', async () => {
    const eighties = await film(word(), 1985);
    const nineties = await film(word(), 1994);
    const undated = await film(word(), 2001);
    await sql(`UPDATE media SET release_year = NULL, release_date = NULL WHERE id = $1`, [undated]);
    const inEighties = (await sorted('kind=film&decade=1980')).map((item) => item.id);
    expect(inEighties).toContain(eighties);
    expect(inEighties).not.toContain(nineties);
    expect(inEighties).not.toContain(undated);
    const newest = (await sorted('kind=film&decade=1990&sort=newest')).map((item) => item.id);
    expect(newest).toContain(nineties);
  });

  it('only lists works with enough ratings as top rated', async () => {
    const few = await film(word(), 1960);
    await ratedBy(few, 2, 100);
    const enough = await film(word(), 1960);
    await ratedBy(enough, 3, 100);
    await refresh();
    const found = (await sorted('kind=film&decade=1960&sort=rating')).map((item) => item.id);
    expect(found).toContain(enough);
    expect(found).not.toContain(few);
  });

  it('refuses bad cursors, sorts and decades', async () => {
    for (const query of [
      'sort=nope',
      'decade=1995',
      'decade=1800',
      'decade=abc',
      'sort=popular&cursor=nonsense',
      `sort=popular&cursor=${Buffer.from('{"d":"2020-01-01","id":"00000000-0000-7000-8000-000000000000"}').toString('base64url')}`,
      `sort=newest&cursor=${Buffer.from('{"p":3,"id":"00000000-0000-7000-8000-000000000000"}').toString('base64url')}`,
      `sort=popular&cursor=${Buffer.from('{"p":"x","id":"00000000-0000-7000-8000-000000000000"}').toString('base64url')}`,
    ]) {
      expect((await as(null).get(`/v1/media?${query}`)).statusCode, query).toBe(400);
    }
  });
});
