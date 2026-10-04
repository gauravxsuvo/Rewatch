import type { DiaryCreated, MediaStats, Page, Review } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

const MISSING = '00000000-0000-7000-8000-000000000000';
const errorOf = (res: { json: () => unknown }) =>
  (
    res.json() as {
      error: { code: string; details?: { reviewId?: string; fields?: Array<{ path: string }> } };
    }
  ).error;

async function write(user: SignedUpUser, mediaId: string, extra: Record<string, unknown> = {}) {
  const res = await as(user).post('/v1/reviews', { mediaId, body: 'A fine film.', ...extra });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Review>();
}

const statsOf = async (id: string) =>
  (await as(null).get(`/v1/media/${id}/stats`)).json<MediaStats>();
const reviewsOf = async (viewer: SignedUpUser | null, mediaId: string, query = '') => {
  const res = await as(viewer).get(`/v1/media/${mediaId}/reviews${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Page<Review>>();
};

describe('writing a review', () => {
  it('publishes a review and counts it for the work', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const review = await write(user, film, { body: '  Quietly devastating.  ' });
    expect(review).toMatchObject({
      body: 'Quietly devastating.',
      shielded: false,
      containsSpoilers: false,
      spoilerThrough: null,
      rating: null,
      watchedOn: null,
      diaryEntryId: null,
      likeCount: 0,
      commentCount: 0,
      likedByMe: false,
      editedAt: null,
      media: { id: film, kind: 'film' },
      author: { id: user.id, username: user.username },
    });
    expect((await statsOf(film)).reviewCount).toBe(1);
    const read = await as(null).get(`/v1/reviews/${review.id}`);
    expect(read.statusCode).toBe(200);
    expect(read.json<Review>().body).toBe('Quietly devastating.');
  });

  it('allows one review per work and says which one exists', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const first = await write(user, film);
    const second = await as(user).post('/v1/reviews', { mediaId: film, body: 'Again.' });
    expect(second.statusCode).toBe(409);
    expect(errorOf(second)).toMatchObject({
      code: 'review_exists',
      details: { reviewId: first.id },
    });
    expect((await statsOf(film)).reviewCount).toBe(1);
    // Two requests at once still make one review.
    const other = await works.film();
    const racing = await Promise.all(
      [1, 2, 3].map(() => as(user).post('/v1/reviews', { mediaId: other, body: 'Racing.' })),
    );
    expect(racing.map((res) => res.statusCode).sort()).toEqual([201, 409, 409]);
    expect((await statsOf(other)).reviewCount).toBe(1);
  });

  it('lets people review the same work independently', async () => {
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    await write(a, film);
    await write(b, film);
    expect((await statsOf(film)).reviewCount).toBe(2);
    expect((await reviewsOf(null, film)).items).toHaveLength(2);
  });

  it('validates the request', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const post = (body: unknown) => as(user).post('/v1/reviews', body);
    expect((await post({ mediaId: film, body: '' })).statusCode).toBe(400);
    expect((await post({ mediaId: film, body: '   \n  ' })).statusCode).toBe(400);
    expect((await post({ mediaId: film, body: 'x'.repeat(20_001) })).statusCode).toBe(400);
    expect((await post({ mediaId: film, body: 'bad\u0000text' })).statusCode).toBe(400);
    expect((await post({ mediaId: film, body: 'bidi ‮ trick' })).statusCode).toBe(400);
    expect((await post({ mediaId: film, body: 'ok', rating: 100 })).statusCode).toBe(400);
    expect((await post({ mediaId: 'not-a-uuid', body: 'ok' })).statusCode).toBe(400);
    expect((await post({ body: 'ok' })).statusCode).toBe(400);
    expect((await post({ mediaId: MISSING, body: 'ok' })).statusCode).toBe(404);
    expect((await as(null).post('/v1/reviews', { mediaId: film, body: 'ok' })).statusCode).toBe(
      401,
    );
    // The longest allowed review goes through, and line breaks are normalised.
    const long = await post({ mediaId: film, body: `${'x'.repeat(19_980)}\r\n\r\n\r\n\r\nend` });
    expect(long.statusCode, long.body).toBe(201);
    expect(long.json<Review>().body).toBe(`${'x'.repeat(19_980)}\n\nend`);
  });

  it('keeps suspended accounts from writing', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '7 days' WHERE id = $1`,
      [user.id],
    );
    const res = await as(user).post('/v1/reviews', { mediaId: film, body: 'Hello' });
    expect(res.statusCode).toBe(403);
  });

  it('snapshots your rating when you save, and leaves it alone otherwise', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await as(user).put(`/v1/me/media/${film}`, { rating: 80 });
    const review = await write(user, film);
    expect(review.rating).toBe(80);
    await as(user).put(`/v1/me/media/${film}`, { rating: 20 });
    expect((await as(user).get(`/v1/reviews/${review.id}`)).json<Review>().rating).toBe(80);
    const saved = await as(user).patch(`/v1/reviews/${review.id}`, { body: 'Changed my mind.' });
    expect(saved.json<Review>()).toMatchObject({ rating: 20, body: 'Changed my mind.' });
    await as(user).put(`/v1/me/media/${film}`, { rating: null });
    const unrated = await as(user).patch(`/v1/reviews/${review.id}`, { body: 'Unrated now.' });
    expect(unrated.json<Review>().rating).toBeNull();
  });
});

describe('linking a review to a diary entry', () => {
  const log = async (user: SignedUpUser, mediaId: string, consumedOn: string) =>
    (await as(user).post('/v1/me/diary', { mediaId, consumedOn })).json<DiaryCreated>().entry;

  it('takes the latest entry by default and shows its date', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await log(user, film, '2024-01-01');
    const latest = await log(user, film, '2025-06-01');
    const review = await write(user, film);
    expect(review).toMatchObject({ diaryEntryId: latest.id, watchedOn: '2025-06-01' });
    // Others see the date but not the entry id.
    const other = await signup(ctx().app);
    expect((await as(other).get(`/v1/reviews/${review.id}`)).json<Review>()).toMatchObject({
      diaryEntryId: null,
      watchedOn: '2025-06-01',
    });
    // And the diary entry points back at the review.
    const diary = (await as(user).get(`/v1/users/${user.username}/diary`)).json<
      Page<{ id: string; reviewId: string | null }>
    >();
    expect(diary.items.find((entry) => entry.id === latest.id)?.reviewId).toBe(review.id);
    expect(diary.items.filter((entry) => entry.reviewId !== null)).toHaveLength(1);
  });

  it('can be unlinked, linked to another entry, or left without one', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const first = await log(user, film, '2024-01-01');
    await log(user, film, '2025-06-01');
    const review = await write(user, film, { diaryEntryId: first.id });
    expect(review).toMatchObject({ diaryEntryId: first.id, watchedOn: '2024-01-01' });
    const none = await as(user).patch(`/v1/reviews/${review.id}`, { diaryEntryId: null });
    expect(none.json<Review>()).toMatchObject({ diaryEntryId: null, watchedOn: null });
    const back = await as(user).patch(`/v1/reviews/${review.id}`, { diaryEntryId: first.id });
    expect(back.json<Review>().watchedOn).toBe('2024-01-01');

    const bare = await works.film();
    await log(user, bare, '2025-01-01');
    expect((await write(user, bare, { diaryEntryId: null })).diaryEntryId).toBeNull();
  });

  it("refuses someone else's entry or another work's, and forgets a deleted entry", async () => {
    const [user, other] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    const otherFilm = await works.film();
    const theirs = await log(other, film, '2024-01-01');
    const elsewhere = await log(user, otherFilm, '2024-01-01');
    for (const diaryEntryId of [theirs.id, elsewhere.id, MISSING]) {
      const res = await as(user).post('/v1/reviews', { mediaId: film, body: 'x', diaryEntryId });
      expect(res.statusCode).toBe(400);
      expect(errorOf(res).details?.fields?.[0]?.path).toBe('body.diaryEntryId');
    }
    const mine = await log(user, film, '2024-02-02');
    const review = await write(user, film);
    expect(review.diaryEntryId).toBe(mine.id);
    expect((await as(user).del(`/v1/me/diary/${mine.id}`)).statusCode).toBe(204);
    expect((await as(user).get(`/v1/reviews/${review.id}`)).json<Review>()).toMatchObject({
      diaryEntryId: null,
      watchedOn: null,
      body: 'A fine film.',
    });
  });
});

describe('editing and deleting', () => {
  it('edits text and marks it edited only when something changed', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const review = await write(user, film, { body: 'First thoughts.' });
    const same = await as(user).patch(`/v1/reviews/${review.id}`, { body: 'First thoughts.' });
    expect(same.json<Review>().editedAt).toBeNull();
    const edited = await as(user).patch(`/v1/reviews/${review.id}`, { body: 'Second thoughts.' });
    expect(edited.statusCode).toBe(200);
    expect(edited.json<Review>()).toMatchObject({ body: 'Second thoughts.' });
    expect(edited.json<Review>().editedAt).not.toBeNull();
    const spoilers = await as(user).patch(`/v1/reviews/${review.id}`, { containsSpoilers: true });
    expect(spoilers.json<Review>().containsSpoilers).toBe(true);
  });

  it('validates edits and keeps them to the author', async () => {
    const [author, other] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    const review = await write(author, film);
    const url = `/v1/reviews/${review.id}`;
    expect((await as(author).patch(url, {})).statusCode).toBe(400);
    expect((await as(author).patch(url, { body: '' })).statusCode).toBe(400);
    expect((await as(author).patch(url, { mediaId: film })).statusCode).toBe(400);
    expect((await as(null).patch(url, { body: 'hi' })).statusCode).toBe(401);
    expect((await as(other).patch(url, { body: 'hijack' })).statusCode).toBe(404);
    expect((await as(other).del(url)).statusCode).toBe(404);
    expect((await as(author).patch(`/v1/reviews/${MISSING}`, { body: 'x' })).statusCode).toBe(404);
    expect((await as(author).get(url)).json<Review>().body).toBe('A fine film.');
  });

  it('deletes: the text is erased, the count drops and a new review is possible', async () => {
    const [author, fan] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    const review = await write(author, film, { body: 'Short-lived opinion.' });
    await as(fan).post(`/v1/reviews/${review.id}/like`);
    expect((await as(author).del(`/v1/reviews/${review.id}`)).statusCode).toBe(204);
    expect((await as(author).get(`/v1/reviews/${review.id}`)).statusCode).toBe(404);
    expect((await as(null).get(`/v1/reviews/${review.id}`)).statusCode).toBe(404);
    expect((await as(author).del(`/v1/reviews/${review.id}`)).statusCode).toBe(404);
    expect((await as(fan).post(`/v1/reviews/${review.id}/like`)).statusCode).toBe(404);
    expect((await statsOf(film)).reviewCount).toBe(0);
    expect((await reviewsOf(null, film)).items).toEqual([]);
    const [row] = await sql<{ body: string; deleted: boolean; rating: number | null }>(
      `SELECT body, deleted_at IS NOT NULL AS deleted, rating FROM reviews WHERE id = $1`,
      [review.id],
    );
    expect(row).toEqual({ body: '', deleted: true, rating: null });
    const again = await write(author, film, { body: 'Second attempt.' });
    expect(again.id).not.toBe(review.id);
    expect((await statsOf(film)).reviewCount).toBe(1);
  });
});

describe('lists of reviews', () => {
  it('pages recent reviews newest first without gaps or repeats', async () => {
    const film = await works.film();
    const users = await Promise.all(Array.from({ length: 5 }, () => signup(ctx().app)));
    const written: string[] = [];
    for (const user of users) written.push((await write(user, film, { body: user.username })).id);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<Review> = await reviewsOf(
        null,
        film,
        `?sort=recent&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual([...written].reverse());
  });

  it('puts the most liked first, then the newest', async () => {
    const film = await works.film();
    const [a, b, c, fan1, fan2] = await Promise.all(
      Array.from({ length: 5 }, () => signup(ctx().app)),
    );
    const first = await write(a!, film);
    const second = await write(b!, film);
    const third = await write(c!, film);
    for (const fan of [fan1!, fan2!]) await as(fan).post(`/v1/reviews/${second.id}/like`);
    await as(fan1!).post(`/v1/reviews/${first.id}/like`);
    const popular = await reviewsOf(null, film, '?sort=popular');
    expect(popular.items.map((item) => item.id)).toEqual([second.id, first.id, third.id]);
    expect(popular.items.map((item) => item.likeCount)).toEqual([2, 1, 0]);
    // The default sort is popular, and pages follow it.
    const page1 = await reviewsOf(null, film, '?limit=2');
    expect(page1.items.map((item) => item.id)).toEqual([second.id, first.id]);
    const page2 = await reviewsOf(null, film, `?limit=2&cursor=${page1.nextCursor}`);
    expect(page2.items.map((item) => item.id)).toEqual([third.id]);
    expect(page2.nextCursor).toBeNull();
  });

  it('shows what the viewer liked, and "friends" only to people they follow', async () => {
    const film = await works.film();
    const [viewer, friend, stranger] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    const friendly = await write(friend!, film);
    const strange = await write(stranger!, film);
    const mine = await write(viewer!, film);
    await as(viewer!).post(`/v1/users/${friend!.username}/follow`);
    await as(viewer!).post(`/v1/reviews/${strange.id}/like`);
    const all = await reviewsOf(viewer!, film, '?sort=recent');
    expect(all.items.map((item) => [item.id, item.likedByMe])).toEqual([
      [mine.id, false],
      [strange.id, true],
      [friendly.id, false],
    ]);
    const friends = await reviewsOf(viewer!, film, '?sort=friends');
    expect(friends.items.map((item) => item.id)).toEqual([mine.id, friendly.id]);
    expect((await as(null).get(`/v1/media/${film}/reviews?sort=friends`)).statusCode).toBe(401);
  });

  it('rejects bad queries and tampered cursors, and 404s unknown works', async () => {
    const film = await works.film();
    const user = await signup(ctx().app);
    await write(user, film);
    const get = (query: string) => as(null).get(`/v1/media/${film}/reviews${query}`);
    expect((await get('?sort=best')).statusCode).toBe(400);
    expect((await get('?limit=0')).statusCode).toBe(400);
    expect((await get('?cursor=garbage')).statusCode).toBe(400);
    const popular = (await get('?sort=popular&limit=1')).json<Page<Review>>();
    const recentCursor = Buffer.from(
      JSON.stringify({ at: '2025-01-01T00:00:00.000000Z', id: MISSING }),
    ).toString('base64url');
    // A cursor from one sort is not valid for another.
    expect((await get(`?sort=popular&cursor=${recentCursor}`)).statusCode).toBe(400);
    expect(popular.items).toHaveLength(1);
    expect((await as(null).get(`/v1/media/${MISSING}/reviews`)).statusCode).toBe(404);
  });

  it("lists a user's reviews newest first, filtered by kind", async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const { album } = await works.album();
    const filmReview = await write(user, film);
    const albumReview = await write(user, album);
    const all = await as(null).get(`/v1/users/${user.username}/reviews`);
    expect(all.json<Page<Review>>().items.map((item) => item.id)).toEqual([
      albumReview.id,
      filmReview.id,
    ]);
    const onlyFilms = await as(null).get(`/v1/users/${user.username}/reviews?kind=film`);
    expect(onlyFilms.json<Page<Review>>().items.map((item) => item.id)).toEqual([filmReview.id]);
    expect((await as(null).get('/v1/users/nobody_at_all/reviews')).statusCode).toBe(404);
  });

  it('answers "my review of this work" for the signed-in viewer only', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    expect(
      (await as(user).get(`/v1/me/reviews?mediaId=${film}`)).json<Page<Review>>().items,
    ).toEqual([]);
    const review = await write(user, film);
    const mine = await as(user).get(`/v1/me/reviews?mediaId=${film}`);
    expect(mine.json<Page<Review>>().items.map((item) => item.id)).toEqual([review.id]);
    expect((await as(null).get(`/v1/me/reviews?mediaId=${film}`)).statusCode).toBe(401);
    expect((await as(user).get('/v1/me/reviews')).statusCode).toBe(400);
  });
});

describe('likes', () => {
  it('likes and unlikes idempotently, with an exact count', async () => {
    const [author, fan] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    const review = await write(author, film);
    const like = () => as(fan).post(`/v1/reviews/${review.id}/like`);
    expect((await like()).json()).toEqual({ liked: true, likeCount: 1 });
    expect((await like()).json()).toEqual({ liked: true, likeCount: 1 });
    expect((await as(fan).get(`/v1/reviews/${review.id}`)).json<Review>()).toMatchObject({
      likeCount: 1,
      likedByMe: true,
    });
    const unlike = () => as(fan).del(`/v1/reviews/${review.id}/like`);
    expect((await unlike()).json()).toEqual({ liked: false, likeCount: 0 });
    expect((await unlike()).json()).toEqual({ liked: false, likeCount: 0 });
  });

  it('refuses likes on your own review, from anonymous callers and on missing reviews', async () => {
    const [author, fan] = [await signup(ctx().app), await signup(ctx().app)];
    const review = await write(author, await works.film());
    const own = await as(author).post(`/v1/reviews/${review.id}/like`);
    expect(own.statusCode).toBe(400);
    expect(errorOf(own).code).toBe('own_content');
    expect((await as(null).post(`/v1/reviews/${review.id}/like`)).statusCode).toBe(401);
    expect((await as(fan).post(`/v1/reviews/${MISSING}/like`)).statusCode).toBe(404);
    expect((await as(fan).del(`/v1/reviews/${MISSING}/like`)).statusCode).toBe(404);
  });

  it('counts exactly under concurrent likes and unlikes', async () => {
    const author = await signup(ctx().app);
    const fans = await Promise.all(Array.from({ length: 12 }, () => signup(ctx().app)));
    const review = await write(author, await works.film());
    await Promise.all(fans.map((fan) => as(fan).post(`/v1/reviews/${review.id}/like`)));
    await Promise.all(fans.map((fan) => as(fan).post(`/v1/reviews/${review.id}/like`)));
    expect((await as(null).get(`/v1/reviews/${review.id}`)).json<Review>().likeCount).toBe(12);
    await Promise.all(fans.slice(0, 5).map((fan) => as(fan).del(`/v1/reviews/${review.id}/like`)));
    expect((await as(null).get(`/v1/reviews/${review.id}`)).json<Review>().likeCount).toBe(7);
    const [row] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM review_likes WHERE review_id = $1`,
      [review.id],
    );
    expect(row!.n).toBe(7);
  });
});

describe('counters and housekeeping', () => {
  it('counts reviews per work through writes, deletes and a repair', async () => {
    const film = await works.film();
    const users = await Promise.all(Array.from({ length: 3 }, () => signup(ctx().app)));
    const reviews = [];
    for (const user of users) reviews.push(await write(user, film));
    expect((await statsOf(film)).reviewCount).toBe(3);
    await as(users[0]!).del(`/v1/reviews/${reviews[0]!.id}`);
    expect((await statsOf(film)).reviewCount).toBe(2);
    // The ledger and the review count live side by side: tracking changes leave it alone.
    await as(users[1]!).put(`/v1/me/media/${film}`, { rating: 60, status: 'completed' });
    expect(await statsOf(film)).toMatchObject({
      reviewCount: 2,
      ratingCount: 1,
      completedCount: 1,
    });
    await sql(`UPDATE media_stats SET review_count = 9 WHERE media_id = $1`, [film]);
    await sql(`UPDATE reviews SET like_count = 4, comment_count = 3 WHERE id = $1`, [
      reviews[1]!.id,
    ]);
    const first = await ctx().app.services.reviews.maintain();
    expect(first.repaired).toBeGreaterThanOrEqual(3);
    expect(await statsOf(film)).toMatchObject({ reviewCount: 2, ratingCount: 1 });
    expect((await as(null).get(`/v1/reviews/${reviews[1]!.id}`)).json<Review>()).toMatchObject({
      likeCount: 0,
      commentCount: 0,
    });
    expect((await ctx().app.services.reviews.maintain()).repaired).toBe(0);
  });

  it('stays consistent when reviews and tracking changes race on the same work', async () => {
    const film = await works.film();
    const users = await Promise.all(Array.from({ length: 10 }, () => signup(ctx().app)));
    const results = await Promise.all(
      users.flatMap((user, index) => [
        as(user).put(`/v1/me/media/${film}`, { rating: 60, status: 'completed', liked: true }),
        as(user).post('/v1/reviews', { mediaId: film, body: `Take ${index}` }),
      ]),
    );
    expect(results.map((res) => res.statusCode).filter((code) => code >= 500)).toEqual([]);
    // Half of them take it back while the others keep going.
    const written = (await reviewsOf(null, film, '?limit=100')).items;
    expect(written).toHaveLength(10);
    const deletions = await Promise.all([
      ...written.slice(0, 5).map((review) => {
        const author = users.find((user) => user.id === review.author.id)!;
        return as(author).del(`/v1/reviews/${review.id}`);
      }),
      ...users.slice(5).map((user) => as(user).put(`/v1/me/media/${film}`, { rating: 100 })),
    ]);
    expect(deletions.map((res) => res.statusCode).filter((code) => code >= 500)).toEqual([]);
    expect(await statsOf(film)).toMatchObject({ reviewCount: 5, ratingCount: 10, likeCount: 10 });
    // Nothing for the nightly repair to fix.
    expect((await ctx().app.services.reviews.maintain()).repaired).toBe(0);
    expect(await ctx().app.services.tracking.reconcile()).toMatchObject({ stats: 0 });
  });

  it('removes old tombstones and keeps recent ones', async () => {
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    const old = await write(a, film);
    const recent = await write(b, film);
    await as(a).del(`/v1/reviews/${old.id}`);
    await as(b).del(`/v1/reviews/${recent.id}`);
    await sql(`UPDATE reviews SET deleted_at = now() - interval '31 days' WHERE id = $1`, [old.id]);
    expect((await ctx().app.services.reviews.maintain()).purged).toBeGreaterThanOrEqual(1);
    const rows = await sql<{ id: string }>(`SELECT id FROM reviews WHERE id = ANY($1::uuid[])`, [
      [old.id, recent.id],
    ]);
    expect(rows.map((row) => row.id)).toEqual([recent.id]);
  });

  it("takes an erased account's likes, comments and reviews out of the counters", async () => {
    const [leaver, stayer] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    const other = await works.film();
    const stayers = await write(stayer, film);
    await write(leaver, other);
    await as(leaver).post(`/v1/reviews/${stayers.id}/like`);
    const comment = await as(stayer).post(`/v1/reviews/${stayers.id}/comments`, { body: 'Hello' });
    await as(leaver).post(`/v1/comments/${comment.json<{ id: string }>().id}/like`);
    await as(leaver).post(`/v1/reviews/${stayers.id}/comments`, { body: 'Leaving soon' });
    expect((await as(null).get(`/v1/reviews/${stayers.id}`)).json<Review>()).toMatchObject({
      likeCount: 1,
      commentCount: 2,
    });
    expect((await statsOf(other)).reviewCount).toBe(1);

    expect((await as(leaver).post('/v1/me/delete', { password: leaver.password })).statusCode).toBe(
      202,
    );
    await sql(`UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`, [
      leaver.id,
    ]);
    expect(await ctx().app.services.users.purgeDueAccounts()).toBeGreaterThanOrEqual(1);

    expect((await as(null).get(`/v1/reviews/${stayers.id}`)).json<Review>()).toMatchObject({
      likeCount: 0,
      commentCount: 1,
    });
    expect((await statsOf(other)).reviewCount).toBe(0);
    expect((await statsOf(film)).reviewCount).toBe(1);
    const [row] = await sql<{ like_count: number }>(
      `SELECT like_count FROM comments WHERE id = $1`,
      [comment.json<{ id: string }>().id],
    );
    expect(row!.like_count).toBe(0);
    // Nothing the nightly job would have to repair.
    expect((await ctx().app.services.reviews.maintain()).repaired).toBe(0);
  });
});
