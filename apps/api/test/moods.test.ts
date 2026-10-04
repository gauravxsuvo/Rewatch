import {
  MOODS,
  MOOD_DERIVED_CAP,
  MOOD_MIN_SCORE,
  MOOD_VOTES_PER_WORK,
  type MoodList,
  type MoodPage,
  type WorkMoods,
} from '@rewatch/contracts';
import { sql as drizzleSql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { tasteHelpers } from './support/taste';

const ctx = useTestApp();
const t = tasteHelpers(ctx);
const { as, sql, works } = t;

const refresh = () => ctx().app.services.moods.refresh();

const page = async (viewer: SignedUpUser | null, slug: string, query = '') => {
  const res = await as(viewer).get(`/v1/moods/${slug}${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<MoodPage>();
};
const moodsOf = async (viewer: SignedUpUser | null, mediaId: string) => {
  const res = await as(viewer).get(`/v1/media/${mediaId}/moods`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<WorkMoods>();
};
const vote = (user: SignedUpUser, mediaId: string, slug: string) =>
  as(user).put(`/v1/media/${mediaId}/moods/${slug}`, {});
const unvote = (user: SignedUpUser, mediaId: string, slug: string) =>
  as(user).del(`/v1/media/${mediaId}/moods/${slug}`);

/** The rows of a work's moods as stored. */
const stored = (mediaId: string) =>
  sql<{ slug: string; derived: number; votes: number; score: number }>(
    `SELECT g.slug, mm.derived::float8 AS derived, mm.votes, mm.score::float8 AS score
     FROM media_moods mm JOIN genres g ON g.id = mm.mood_id
     WHERE mm.media_id = $1 ORDER BY g.slug`,
    [mediaId],
  );
const slugsOf = async (mediaId: string) => (await stored(mediaId)).map((row) => row.slug);

/** A film that is a given set of genres, with its moods derived. */
const film = async (...genres: string[]) => {
  const id = await t.film({ genres });
  return id;
};

describe('the vocabulary', () => {
  it('is in the database exactly as the contracts say, and every hint names a real genre', async () => {
    const rows = await sql<{ slug: string; name: string; applies_to: string[] }>(
      `SELECT slug, name, applies_to FROM genres WHERE type = 'mood' ORDER BY slug`,
    );
    expect(rows).toEqual(
      [...MOODS]
        .sort((a, b) => (a.slug < b.slug ? -1 : 1))
        .map((mood) => ({ slug: mood.slug, name: mood.name, applies_to: [...mood.appliesTo] })),
    );
    const known = new Set(
      (await sql<{ slug: string }>(`SELECT slug FROM genres WHERE type <> 'mood'`)).map(
        (row) => row.slug,
      ),
    );
    for (const mood of MOODS) {
      for (const genre of Object.keys(mood.genres)) {
        expect(known.has(genre), `${mood.slug} hints at an unknown genre ${genre}`).toBe(true);
      }
      expect(Object.values(mood.genres).every((hint) => hint > 0 && hint <= 1)).toBe(true);
    }
    expect(new Set(MOODS.map((mood) => mood.slug)).size).toBe(MOODS.length);
  });

  it('keeps mood rows out of the genres people see (browse, statistics, taste)', async () => {
    const res = await as(null).get('/v1/genres');
    const slugs = res.json<{ items: Array<{ slug: string; type: string }> }>().items;
    expect(slugs.some((genre) => genre.type === 'mood')).toBe(false);
  });
});

describe("what a work's genres say about its mood", () => {
  it('gives a comedy that is also a family film the feel-good, cozy and funny moods, capped so votes can beat it', async () => {
    const id = await film('comedy', 'family');
    await refresh();
    const rows = await stored(id);
    const bySlug = new Map(rows.map((row) => [row.slug, row]));
    expect(bySlug.get('funny')!.derived).toBeCloseTo(0.6, 5);
    expect(bySlug.get('feel-good')!.derived).toBeCloseTo(MOOD_DERIVED_CAP, 5);
    expect(rows.every((row) => row.derived <= MOOD_DERIVED_CAP + 1e-6)).toBe(true);
    expect(bySlug.get('feel-good')!.votes).toBe(0);
    expect(bySlug.get('feel-good')!.score).toBeGreaterThanOrEqual(MOOD_MIN_SCORE);
  });

  it('lets a weak hint count only together with another, or with a vote', async () => {
    const drama = await film('drama');
    const dramaRomance = await film('drama', 'romance');
    await refresh();
    const strong = (rows: Array<{ slug: string; score: number }>, slug: string) =>
      rows.some((row) => row.slug === slug && row.score >= MOOD_MIN_SCORE);
    expect(strong(await stored(drama), 'heartbreaking')).toBe(false);
    expect(strong(await stored(dramaRomance), 'heartbreaking')).toBe(true);
  });

  it('gives a horror film the scary and tense moods and a documentary the thought-provoking one', async () => {
    const horror = await film('horror');
    const documentary = await film('documentary');
    await refresh();
    expect(await slugsOf(horror)).toEqual(expect.arrayContaining(['scary', 'tense', 'dark']));
    expect(await slugsOf(documentary)).toContain('thought-provoking');
  });

  it('keeps the moods to the kinds of work they are for', async () => {
    const punkFilm = await film('punk'); // a music genre on a film
    const { album } = await works.album(2);
    await works.tag(album, 'punk', 'funk');
    await refresh();
    expect(await slugsOf(punkFilm)).not.toContain('energetic'); // for albums only
    expect(await slugsOf(album)).toEqual(expect.arrayContaining(['energetic', 'adrenaline']));
    const comedy = await film('comedy');
    await refresh();
    expect(await slugsOf(comedy)).not.toContain('energetic');
  });

  it('gives moods to top-level works only, not to episodes, seasons or tracks', async () => {
    const show = await works.series([2]);
    await works.tag(show.series, 'comedy');
    await refresh();
    expect(await slugsOf(show.series)).toContain('funny');
    for (const id of [...show.seasons, ...show.episodes.flat()]) {
      expect(await stored(id)).toEqual([]);
    }
    const { album, tracks } = await works.album(2);
    await works.tag(album, 'jazz');
    await refresh();
    expect(await slugsOf(album)).toContain('chill');
    for (const id of tracks) expect(await stored(id)).toEqual([]);
  });

  it('writes only what changed, follows a change of genres and forgets a merged-away work', async () => {
    const id = await film('comedy');
    const first = await refresh();
    expect(first.derived).toBeGreaterThan(0);
    expect((await refresh()).derived).toBe(0);

    await sql(`DELETE FROM media_genres WHERE media_id = $1`, [id]);
    await works.tag(id, 'horror');
    const changed = await refresh();
    expect(changed.derived).toBeGreaterThan(0);
    const slugs = await slugsOf(id);
    expect(slugs).toContain('scary');
    expect(slugs).not.toContain('funny');

    const survivor = await film('horror');
    await sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [id, survivor]);
    await refresh();
    expect(await stored(id)).toEqual([]);
  });

  it("keeps a work's votes when its genres stop suggesting the mood", async () => {
    const id = await film('comedy');
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    for (const user of [a, b]) await t.rate(user, id, 80);
    await refresh();
    expect((await vote(a, id, 'funny')).statusCode).toBe(200);
    expect((await vote(b, id, 'funny')).statusCode).toBe(200);
    await sql(`DELETE FROM media_genres WHERE media_id = $1`, [id]);
    await refresh();
    const rows = await stored(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ slug: 'funny', derived: 0, votes: 2 });
    expect(rows[0]!.score).toBeCloseTo(0.5, 5);
  });
});

describe('the list of moods', () => {
  it('lists every mood with how many works are in it', async () => {
    const id = await film('horror');
    await refresh();
    const res = await as(null).get('/v1/moods');
    expect(res.statusCode).toBe(200);
    const list = res.json<MoodList>();
    expect(list.items.map((mood) => mood.slug)).toEqual(MOODS.map((mood) => mood.slug));
    const scary = list.items.find((mood) => mood.slug === 'scary')!;
    expect(scary).toMatchObject({ name: 'Scary', appliesTo: ['film', 'series'] });
    expect(scary.tagline.length).toBeGreaterThan(3);
    expect(scary.works).toBeGreaterThanOrEqual(1);
    expect(id).toBeTruthy();
  });

  it('narrows to a kind of work: albums have no funny, films have no energetic', async () => {
    await refresh();
    const albums = (await (await as(null).get('/v1/moods?kind=album')).json<MoodList>()).items;
    expect(albums.map((m) => m.slug)).not.toContain('funny');
    expect(albums.map((m) => m.slug)).toContain('energetic');
    const films = (await (await as(null).get('/v1/moods?kind=film')).json<MoodList>()).items;
    expect(films.map((m) => m.slug)).not.toContain('energetic');
    expect((await as(null).get('/v1/moods?kind=nonsense')).statusCode).toBe(400);
  });

  it('counts works of a kind and nothing that is hidden', async () => {
    const before = (await as(null).get('/v1/moods?kind=film')).json<MoodList>();
    const funny = (list: MoodList) => list.items.find((m) => m.slug === 'funny')!.works;
    const visible = await film('comedy');
    const adult = await film('comedy');
    const merged = await film('comedy');
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    await refresh();
    await sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [merged, visible]);
    const after = (await as(null).get('/v1/moods?kind=film')).json<MoodList>();
    expect(funny(after) - funny(before)).toBe(1);
  });
});

describe("a mood's page", () => {
  it('lists the best fit first, then the better rated, and gives each work its fit', async () => {
    const plain = await film('comedy'); // 60 from its genres
    const backed = await film('comedy'); // 60 from its genres, and two people agree: 80
    const crowd = await works.film({ releaseYear: 2003 }); // no genres, two people say so: 50
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    for (const user of [a, b]) {
      await t.rate(user, backed, 100);
      await t.rate(user, crowd, 60);
    }
    await refresh();
    for (const user of [a, b]) {
      await vote(user, backed, 'funny');
      await vote(user, crowd, 'funny');
    }
    const mine = new Set([plain, backed, crowd]);
    const items = (await page(null, 'funny', '?limit=48')).items.filter((item) =>
      mine.has(item.media.id),
    );
    expect(items.map((item) => [item.media.id, item.fit, item.votes])).toEqual([
      [backed, 80, 2],
      [plain, 60, 0],
      [crowd, 50, 2],
    ]);
    expect(items[0]).toMatchObject({ ratingAverage: 5, ratingCount: 2 });
  });

  it('orders equal fits by rating', async () => {
    const poor = await film('comedy');
    const good = await film('comedy');
    await refresh();
    const raters = [await signup(ctx().app), await signup(ctx().app), await signup(ctx().app)];
    for (const user of raters) await t.rate(user, good, 100);
    for (const user of raters) await t.rate(user, poor, 20);
    // The scores are written hourly; do it now.
    await ctx().app.services.discovery.refreshScores();
    const items = (await page(null, 'funny', '?limit=48')).items.map((item) => item.media.id);
    expect(items.indexOf(good)).toBeLessThan(items.indexOf(poor));
  });

  it('is open to visitors, narrows to a kind and leaves out what nobody may list', async () => {
    const show = await works.series([1], { releaseYear: 2012 });
    await works.tag(show.series, 'comedy');
    const movie = await film('comedy');
    const anime = await t.film({ genres: ['comedy'], formats: ['anime'] });
    const adult = await film('comedy');
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    await refresh();
    const ids = (p: MoodPage) => p.items.map((item) => item.media.id);
    const all = ids(await page(null, 'funny', '?limit=48'));
    expect(all).toEqual(expect.arrayContaining([show.series, movie, anime]));
    expect(all).not.toContain(adult);
    const series = await page(null, 'funny', '?kind=series&limit=48');
    expect(ids(series)).toContain(show.series);
    expect(ids(series)).not.toContain(movie);
    expect(series.kind).toBe('series');
    const onlyAnime = ids(await page(null, 'funny', '?kind=anime&limit=48'));
    expect(onlyAnime).toContain(anime);
    expect(onlyAnime).not.toContain(movie);
  });

  it('is empty, not an error, for a kind the mood cannot have, and 404 for a mood that does not exist', async () => {
    const energeticFilms = await page(null, 'energetic', '?kind=film');
    expect(energeticFilms).toMatchObject({ items: [], hasMore: false });
    expect((await as(null).get('/v1/moods/no-such-mood')).statusCode).toBe(404);
  });

  it('leaves out what a signed-in person has watched, rated, queued or hidden, unless asked', async () => {
    const me = await signup(ctx().app);
    const [watched, queued, hidden, liked, fresh] = [
      await film('comedy'),
      await film('comedy'),
      await film('comedy'),
      await film('comedy'),
      await film('comedy'),
    ];
    await refresh();
    await t.rate(me, watched, 90);
    expect((await as(me).post('/v1/me/backlog', { mediaId: queued })).statusCode).toBeLessThan(300);
    expect(
      (await as(me).put(`/v1/me/recommendations/${hidden}/feedback`, { feedback: 'dismissed' }))
        .statusCode,
    ).toBe(200);
    await t.like(me, liked);
    const mine = new Set([watched, queued, hidden, liked, fresh]);
    const shown = (p: MoodPage) =>
      p.items.map((item) => item.media.id).filter((id) => mine.has(id));

    const hiding = await page(me, 'funny', '?limit=48');
    expect(hiding.hidingSeen).toBe(true);
    expect(shown(hiding)).toEqual([fresh]);
    const showing = await page(me, 'funny', '?limit=48&seen=show');
    expect(showing.hidingSeen).toBe(false);
    expect(shown(showing).sort()).toEqual([watched, queued, hidden, liked, fresh].sort());
    // A visitor has nothing to hide.
    expect((await page(null, 'funny', '?limit=48')).hidingSeen).toBe(false);
  });

  it('pages: limit, offset and whether there is more', async () => {
    for (let n = 0; n < 4; n += 1) await film('comedy');
    await refresh();
    const first = await page(null, 'funny', '?limit=2');
    expect(first.items).toHaveLength(2);
    expect(first.hasMore).toBe(true);
    const second = await page(null, 'funny', '?limit=2&offset=2');
    expect(second.items).toHaveLength(2);
    const ids = [...first.items, ...second.items].map((item) => item.media.id);
    expect(new Set(ids).size).toBe(4);
    const all = await page(null, 'funny', '?limit=48');
    expect(all.items.slice(0, 4).map((item) => item.media.id)).toEqual(ids);
    expect(all.hasMore).toBe(false);
    for (const bad of ['limit=0', 'limit=49', 'offset=-1', 'offset=481', 'seen=maybe']) {
      expect((await as(null).get(`/v1/moods/funny?${bad}`)).statusCode, bad).toBe(400);
    }
  });
});

describe('saying how a work feels', () => {
  it('lets only people who rated, liked or finished it say so', async () => {
    const id = await film('comedy');
    const rater = await signup(ctx().app);
    const liker = await signup(ctx().app);
    const finisher = await signup(ctx().app);
    const bystander = await signup(ctx().app);
    await t.rate(rater, id, 70);
    await t.like(liker, id);
    await t.watch(finisher, id);

    for (const user of [rater, liker, finisher]) {
      expect((await vote(user, id, 'cozy')).statusCode).toBe(200);
    }
    const refused = await vote(bystander, id, 'cozy');
    expect(refused.statusCode).toBe(403);
    expect(await slugsOf(id)).toContain('cozy');
    expect((await stored(id)).find((row) => row.slug === 'cozy')!.votes).toBe(3);

    expect((await as(null).put(`/v1/media/${id}/moods/cozy`, {})).statusCode).toBe(401);
    expect((await as(null).del(`/v1/media/${id}/moods/cozy`)).statusCode).toBe(401);
  });

  it("shows a work's moods, whether you may tag it, and which are yours", async () => {
    const id = await film('comedy');
    const me = await signup(ctx().app);
    const other = await signup(ctx().app);
    await refresh();

    const visitor = await moodsOf(null, id);
    expect(visitor).toMatchObject({
      canVote: false,
      reason: 'signed_out',
      mine: 0,
      limit: MOOD_VOTES_PER_WORK,
    });
    expect(visitor.items.map((item) => item.slug)).toContain('funny');
    expect(visitor.available.map((mood) => mood.slug)).toContain('funny');
    expect(visitor.available.map((mood) => mood.slug)).not.toContain('energetic');
    expect(visitor.items.every((item) => !item.mine)).toBe(true);

    expect(await moodsOf(me, id)).toMatchObject({ canVote: false, reason: 'not_seen' });
    await t.rate(me, id, 80);
    await t.rate(other, id, 80);
    expect(await moodsOf(me, id)).toMatchObject({ canVote: true, reason: null, mine: 0 });
    await vote(me, id, 'funny');
    await vote(me, id, 'feel-good');
    await vote(other, id, 'funny');
    const mine = await moodsOf(me, id);
    expect(mine.mine).toBe(2);
    expect(mine.items.find((item) => item.slug === 'funny')).toMatchObject({
      mine: true,
      votes: 2,
    });
    const others = await moodsOf(other, id);
    expect(others.items.find((item) => item.slug === 'feel-good')?.mine).toBe(false);
    expect(others.mine).toBe(1);
    // Nothing says who voted.
    expect(JSON.stringify(mine)).not.toContain(me.username);
  });

  it('shows people their own tag before enough of them agree, and nobody else', async () => {
    const id = await works.film({ releaseYear: 2002 });
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    for (const user of [a, b]) await t.rate(user, id, 80);
    await vote(a, id, 'epic');
    const own = await moodsOf(a, id);
    expect(own.items.find((item) => item.slug === 'epic')).toMatchObject({
      mine: true,
      votes: 1,
      fit: 33,
    });
    expect(own.mine).toBe(1);
    // One vote is not yet a mood of the work: others do not see it, and it is in no mood's page.
    expect((await moodsOf(b, id)).items.map((item) => item.slug)).not.toContain('epic');
    expect((await moodsOf(null, id)).items).toEqual([]);
    expect(
      (await page(null, 'epic', '?limit=48')).items.map((item) => item.media.id),
    ).not.toContain(id);
  });

  it('counts a vote once however often it is sent, and takes it back', async () => {
    const id = await film('comedy');
    const me = await signup(ctx().app);
    await t.rate(me, id, 80);
    for (let n = 0; n < 3; n += 1) expect((await vote(me, id, 'cozy')).statusCode).toBe(200);
    expect((await stored(id)).find((row) => row.slug === 'cozy')!.votes).toBe(1);
    expect((await unvote(me, id, 'cozy')).statusCode).toBe(200);
    expect((await unvote(me, id, 'cozy')).statusCode).toBe(200);
    expect((await stored(id)).find((row) => row.slug === 'cozy')).toBeUndefined();
    const after = await moodsOf(me, id);
    expect(after.mine).toBe(0);
  });

  it('puts a work in a mood from two votes, or one vote and a hint of its genres', async () => {
    const bare = await works.film({ releaseYear: 2001 });
    const hinted = await film('drama', 'romance'); // heartbreaking from its genres: 0.47, with votes more
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    for (const user of [a, b]) {
      await t.rate(user, bare, 80);
      await t.rate(user, hinted, 80);
    }
    await refresh();
    const inMood = async (slug: string, id: string) =>
      (await page(null, slug, '?limit=48')).items.some((item) => item.media.id === id);

    await vote(a, bare, 'mind-bending');
    expect(await inMood('mind-bending', bare)).toBe(false);
    await vote(b, bare, 'mind-bending');
    expect(await inMood('mind-bending', bare)).toBe(true);
    expect((await stored(bare))[0]!.score).toBeCloseTo(0.5, 5);

    const before = (await stored(hinted)).find((row) => row.slug === 'heartbreaking')!.score;
    await vote(a, hinted, 'heartbreaking');
    const after = (await stored(hinted)).find((row) => row.slug === 'heartbreaking')!.score;
    expect(after).toBeGreaterThan(before);
    const fit = (await page(null, 'heartbreaking', '?limit=48')).items.find(
      (item) => item.media.id === hinted,
    )!;
    expect(fit.votes).toBe(1);
    expect(fit.fit).toBe(Math.round(after * 100));
  });

  it('refuses moods a work cannot have, works that cannot be tagged and too many moods', async () => {
    const id = await film('comedy');
    const me = await signup(ctx().app);
    await t.rate(me, id, 80);
    expect((await vote(me, id, 'energetic')).statusCode).toBe(404); // for albums only
    expect((await vote(me, id, 'no-such-mood')).statusCode).toBe(404);
    expect((await as(me).put(`/v1/media/${id}/moods/cozy`, {})).statusCode).toBe(200);
    expect(
      (await as(me).put(`/v1/media/00000000-0000-4000-8000-000000000000/moods/cozy`, {}))
        .statusCode,
    ).toBe(404);
    expect((await as(me).put(`/v1/media/not-a-uuid/moods/cozy`, {})).statusCode).toBe(400);
    expect(
      (await as(me).get(`/v1/media/00000000-0000-4000-8000-000000000000/moods`)).statusCode,
    ).toBe(404);

    const show = await works.series([2]);
    await t.rate(me, show.series, 80);
    expect((await vote(me, show.episodes[0]![0]!, 'cozy')).statusCode).toBe(404);
    expect((await vote(me, show.seasons[0]!, 'cozy')).statusCode).toBe(404);
    expect((await as(me).get(`/v1/media/${show.episodes[0]![0]!}/moods`)).statusCode).toBe(404);

    const adult = await film('comedy');
    await t.rate(me, adult, 80);
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    expect((await vote(me, adult, 'cozy')).statusCode).toBe(404);

    const slugs = ['funny', 'feel-good', 'romantic', 'dark', 'epic', 'chill'];
    const results = [];
    for (const slug of slugs) results.push((await vote(me, id, slug)).statusCode);
    expect(results.filter((code) => code === 200)).toHaveLength(MOOD_VOTES_PER_WORK - 1);
    expect(results.filter((code) => code === 409)).toHaveLength(2);
    const taken = await moodsOf(me, id);
    expect(taken.mine).toBe(MOOD_VOTES_PER_WORK);
    // A vote refused for the limit leaves no row behind, and one can be swapped.
    expect(
      (
        await sql<{ n: number }>(
          `SELECT count(*)::int AS n FROM media_tag_votes WHERE user_id = $1 AND media_id = $2`,
          [me.id, id],
        )
      )[0]!.n,
    ).toBe(MOOD_VOTES_PER_WORK);
    expect((await unvote(me, id, 'cozy')).statusCode).toBe(200);
    expect((await vote(me, id, 'chill')).statusCode).toBe(200);
  });

  it('counts every vote when many come at once', async () => {
    const id = await film('comedy');
    const voters = await Promise.all(Array.from({ length: 8 }, () => signup(ctx().app)));
    for (const user of voters) await t.rate(user, id, 80);
    const results = await Promise.all(voters.map((user) => vote(user, id, 'epic')));
    expect(results.every((res) => res.statusCode === 200)).toBe(true);
    expect((await stored(id)).find((row) => row.slug === 'epic')!.votes).toBe(8);
    await Promise.all(voters.slice(0, 5).map((user) => unvote(user, id, 'epic')));
    expect((await stored(id)).find((row) => row.slug === 'epic')!.votes).toBe(3);
    const drift = await refresh();
    expect(drift.votes).toBe(0);
  });

  it('repairs a count that drifted, and stops counting a banned account', async () => {
    const id = await film('comedy');
    const [a, b, c] = [await signup(ctx().app), await signup(ctx().app), await signup(ctx().app)];
    for (const user of [a, b, c]) {
      await t.rate(user, id, 80);
      await vote(user, id, 'melancholy');
    }
    const votes = async () => (await stored(id)).find((row) => row.slug === 'melancholy')!.votes;
    expect(await votes()).toBe(3);

    await sql(
      `UPDATE media_moods SET votes = 9 WHERE media_id = $1 AND mood_id = (SELECT id FROM genres WHERE slug = 'melancholy')`,
      [id],
    );
    expect((await refresh()).votes).toBe(1);
    expect(await votes()).toBe(3);

    await sql(`UPDATE users SET status = 'banned' WHERE id = $1`, [c.id]);
    await refresh();
    expect(await votes()).toBe(2);
    await sql(`UPDATE users SET status = 'active' WHERE id = $1`, [c.id]);
    await refresh();
    expect(await votes()).toBe(3);

    // Without a vote and without a hint there is no row at all.
    for (const user of [a, b, c])
      await sql(`DELETE FROM media_tag_votes WHERE user_id = $1`, [user.id]);
    await refresh();
    expect((await stored(id)).find((row) => row.slug === 'melancholy')).toBeUndefined();
  });

  it('is not open to a suspended account, which cannot post', async () => {
    const id = await film('comedy');
    const me = await signup(ctx().app);
    await t.rate(me, id, 80);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [me.id],
    );
    expect((await vote(me, id, 'cozy')).statusCode).toBe(403);
    // Reading is fine.
    expect((await as(me).get(`/v1/media/${id}/moods`)).statusCode).toBe(200);
  });
});

describe('when an account goes', () => {
  it('takes its tags off the works and recounts them', async () => {
    const id = await film('comedy');
    const [gone, kept] = [await signup(ctx().app), await signup(ctx().app)];
    for (const user of [gone, kept]) {
      await t.rate(user, id, 80);
      await vote(user, id, 'cozy');
    }
    const only = await film('comedy');
    await t.rate(gone, only, 80);
    await vote(gone, only, 'dark');
    expect((await stored(only)).some((row) => row.slug === 'dark')).toBe(true);

    // As the purge does it: in the transaction that erases the account.
    await ctx().database.db.transaction(async (tx) => {
      await ctx().app.services.moods.releaseUsers([gone.id], tx);
      await tx.execute(drizzleSql`DELETE FROM users WHERE id = ${gone.id}`);
    });
    expect((await stored(id)).find((row) => row.slug === 'cozy')!.votes).toBe(1);
    expect((await stored(only)).some((row) => row.slug === 'dark')).toBe(false);
    expect((await refresh()).votes).toBe(0);
  });
});

describe('the schema', () => {
  it('refuses rows that say nothing, a derived strength over 1 and a negative count', async () => {
    const id = await film('comedy');
    const mood = (await sql<{ id: number }>(`SELECT id FROM genres WHERE slug = 'epic'`))[0]!.id;
    const insert = (derived: number, votes: number) =>
      sql(`INSERT INTO media_moods (media_id, mood_id, derived, votes) VALUES ($1, $2, $3, $4)`, [
        id,
        mood,
        derived,
        votes,
      ]);
    await expect(insert(0, 0)).rejects.toThrow(/media_moods_not_empty_check/);
    await expect(insert(1.5, 0)).rejects.toThrow(/media_moods_derived_check/);
    await expect(insert(0.5, -1)).rejects.toThrow(/media_moods_votes_check/);
    await insert(0.5, 3);
    const [row] = await stored(id);
    expect(row!.score).toBeCloseTo(1 - 0.5 * (1 - 3 / 5), 5);
  });
});

describe('when moderators merge two works', () => {
  it('moves the tags and the choices to hide a work to the one that survives', async () => {
    const moderator = await signup(ctx().app);
    await sql(`UPDATE users SET role = 'moderator' WHERE id = $1`, [moderator.id]);
    const survivor = await film('comedy');
    const duplicate = await film('comedy');
    const [a, b, c] = [await signup(ctx().app), await signup(ctx().app), await signup(ctx().app)];
    for (const user of [a, b, c]) {
      await t.rate(user, survivor, 80);
      await t.rate(user, duplicate, 80);
    }
    await vote(a, survivor, 'cozy');
    await vote(a, duplicate, 'cozy'); // the same person said it of both: one tag
    await vote(b, duplicate, 'cozy');
    await vote(c, duplicate, 'dark');
    expect(
      (
        await as(a).put(`/v1/me/recommendations/${duplicate}/feedback`, {
          feedback: 'not_interested',
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await as(b).put(`/v1/me/recommendations/${duplicate}/feedback`, { feedback: 'dismissed' }))
        .statusCode,
    ).toBe(200);
    expect(
      (await as(b).put(`/v1/me/recommendations/${survivor}/feedback`, { feedback: 'already_seen' }))
        .statusCode,
    ).toBe(200);

    const res = await as(moderator).post('/v1/admin/catalog/media/merge', {
      fromId: duplicate,
      intoId: survivor,
    });
    expect(res.statusCode, res.body).toBe(200);

    expect(await stored(duplicate)).toEqual([]);
    await refresh(); // what the survivor's genres suggest, as the hourly job does it
    expect(await stored(duplicate)).toEqual([]);
    const rows = await stored(survivor);
    expect(rows.find((row) => row.slug === 'cozy')!.votes).toBe(2);
    expect(rows.find((row) => row.slug === 'dark')!.votes).toBe(1);
    expect(rows.find((row) => row.slug === 'funny')!.derived).toBeGreaterThan(0);
    expect((await moodsOf(a, survivor)).items.find((item) => item.slug === 'cozy')).toMatchObject({
      mine: true,
      votes: 2,
    });

    const feedbackRows = await sql<{ user_id: string; media_id: string; feedback: string }>(
      `SELECT user_id, media_id, feedback FROM recommendation_feedback WHERE user_id = ANY($1) ORDER BY feedback`,
      [[a.id, b.id]],
    );
    expect(feedbackRows).toEqual(
      expect.arrayContaining([
        { user_id: a.id, media_id: survivor, feedback: 'not_interested' },
        { user_id: b.id, media_id: survivor, feedback: 'already_seen' }, // the survivor's own answer stays
      ]),
    );
    expect(feedbackRows).toHaveLength(2);
    expect((await refresh()).votes).toBe(0);
  });
});
