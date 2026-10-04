import type { Comment, Page, Review } from '@rewatch/contracts';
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
const errorOf = (res: { json: () => unknown }) => (res.json() as { error: { code: string } }).error;

async function setup() {
  const [author, alice, bob] = await Promise.all(
    Array.from({ length: 3 }, () => signup(ctx().app)),
  );
  const film = await works.film();
  const review = (
    await as(author!).post('/v1/reviews', { mediaId: film, body: 'Talk about it.' })
  ).json<Review>();
  return { author: author!, alice: alice!, bob: bob!, film, review };
}

async function comment(
  user: SignedUpUser,
  reviewId: string,
  body: string,
  parentId?: string,
): Promise<Comment> {
  const res = await as(user).post(`/v1/reviews/${reviewId}/comments`, {
    body,
    ...(parentId ? { parentId } : {}),
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Comment>();
}

const threadOf = async (viewer: SignedUpUser | null, reviewId: string, query = '') => {
  const res = await as(viewer).get(`/v1/reviews/${reviewId}/comments${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Page<Comment>>();
};
const repliesOf = async (viewer: SignedUpUser | null, commentId: string, query = '') => {
  const res = await as(viewer).get(`/v1/comments/${commentId}/replies${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Page<Comment>>();
};
const countOf = async (viewer: SignedUpUser | null, reviewId: string) =>
  (await as(viewer).get(`/v1/reviews/${reviewId}`)).json<Review>().commentCount;

describe('commenting', () => {
  it('adds comments oldest first and counts them on the review', async () => {
    const { author, alice, bob, review } = await setup();
    const first = await comment(alice, review.id, '  First!  ');
    const second = await comment(bob, review.id, 'Second.');
    const third = await comment(author, review.id, 'Thanks both.');
    expect(first).toMatchObject({
      body: 'First!',
      parentId: null,
      deleted: false,
      likeCount: 0,
      likedByMe: false,
      replyCount: 0,
      editedAt: null,
      reviewId: review.id,
      author: { id: alice.id, username: alice.username },
    });
    const thread = await threadOf(null, review.id);
    expect(thread.items.map((item) => item.id)).toEqual([first.id, second.id, third.id]);
    expect(await countOf(null, review.id)).toBe(3);
  });

  it('pages a long thread without gaps or repeats', async () => {
    const { alice, review } = await setup();
    const made: string[] = [];
    for (let n = 0; n < 5; n += 1) made.push((await comment(alice, review.id, `Comment ${n}`)).id);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<Comment> = await threadOf(
        null,
        review.id,
        `?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(made);
    expect((await as(null).get(`/v1/reviews/${review.id}/comments?cursor=junk`)).statusCode).toBe(
      400,
    );
  });

  it('validates comments and the caller', async () => {
    const { alice, review } = await setup();
    const post = (user: SignedUpUser | null, body: unknown) =>
      as(user).post(`/v1/reviews/${review.id}/comments`, body);
    expect((await post(alice, { body: '' })).statusCode).toBe(400);
    expect((await post(alice, { body: '  ' })).statusCode).toBe(400);
    expect((await post(alice, { body: 'x'.repeat(5001) })).statusCode).toBe(400);
    expect((await post(alice, { body: 'bad\u0007' })).statusCode).toBe(400);
    expect((await post(alice, { body: 'ok', extra: 1 })).statusCode).toBe(400);
    expect((await post(alice, { body: 'ok', parentId: 'nope' })).statusCode).toBe(400);
    expect((await post(null, { body: 'ok' })).statusCode).toBe(401);
    expect((await post(alice, { body: 'x'.repeat(5000) })).statusCode).toBe(201);
    expect(
      (await as(alice).post(`/v1/reviews/${MISSING}/comments`, { body: 'ok' })).statusCode,
    ).toBe(404);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '7 days' WHERE id = $1`,
      [alice.id],
    );
    expect((await post(alice, { body: 'still?' })).statusCode).toBe(403);
  });

  it('keeps counts exact under concurrent comments', async () => {
    const { review } = await setup();
    const people = await Promise.all(Array.from({ length: 10 }, () => signup(ctx().app)));
    await Promise.all(people.map((person) => comment(person, review.id, 'at once')));
    expect(await countOf(null, review.id)).toBe(10);
    expect((await threadOf(null, review.id, '?limit=100')).items).toHaveLength(10);
  });
});

describe('replies', () => {
  it('nest one level under a top-level comment and are listed separately', async () => {
    const { author, alice, bob, review } = await setup();
    const top = await comment(alice, review.id, 'Top level');
    const first = await comment(bob, review.id, 'First reply', top.id);
    const second = await comment(author, review.id, 'Second reply', top.id);
    expect(first.parentId).toBe(top.id);
    const thread = await threadOf(null, review.id);
    expect(thread.items).toHaveLength(1);
    expect(thread.items[0]).toMatchObject({ id: top.id, replyCount: 2 });
    expect((await repliesOf(null, top.id)).items.map((item) => item.id)).toEqual([
      first.id,
      second.id,
    ]);
    const page1 = await repliesOf(null, top.id, '?limit=1');
    expect(page1.items.map((item) => item.id)).toEqual([first.id]);
    const page2 = await repliesOf(null, top.id, `?limit=1&cursor=${page1.nextCursor}`);
    expect(page2.items.map((item) => item.id)).toEqual([second.id]);
    expect(page2.nextCursor).toBeNull();
    expect(await countOf(null, review.id)).toBe(3);
    // A reply has no replies of its own.
    expect((await repliesOf(null, top.id)).items.every((item) => item.replyCount === 0)).toBe(true);
  });

  it('cannot go deeper, or cross to another review, or answer a missing comment', async () => {
    const { alice, bob, film, review } = await setup();
    const top = await comment(alice, review.id, 'Top level');
    const reply = await comment(bob, review.id, 'A reply', top.id);
    const deep = await as(alice).post(`/v1/reviews/${review.id}/comments`, {
      body: 'Reply to a reply',
      parentId: reply.id,
    });
    expect(deep.statusCode).toBe(400);
    expect(errorOf(deep).code).toBe('comment_too_deep');

    const other = (
      await as(bob).post('/v1/reviews', { mediaId: await works.film(), body: 'Another review' })
    ).json<Review>();
    const crossed = await as(alice).post(`/v1/reviews/${other.id}/comments`, {
      body: 'Wrong thread',
      parentId: top.id,
    });
    expect(crossed.statusCode).toBe(404);
    const missing = await as(alice).post(`/v1/reviews/${review.id}/comments`, {
      body: 'Nobody home',
      parentId: MISSING,
    });
    expect(missing.statusCode).toBe(404);
    expect(await countOf(null, review.id)).toBe(2);
    expect(film).toBeTruthy();
    // The database refuses a bad parent as well, whatever the service does.
    await expect(
      sql(
        `INSERT INTO comments (author_id, review_id, parent_id, body) VALUES ($1, $2, $3, 'sneaky')`,
        [alice.id, review.id, reply.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql(
        `INSERT INTO comments (author_id, review_id, parent_id, body) VALUES ($1, $2, $3, 'sneaky')`,
        [alice.id, other.id, top.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('editing and deleting comments', () => {
  it('lets only the author edit, and marks the edit', async () => {
    const { author, alice, review } = await setup();
    const mine = await comment(alice, review.id, 'Typo hree');
    const url = `/v1/comments/${mine.id}`;
    expect((await as(author).patch(url, { body: 'hijack' })).statusCode).toBe(404);
    expect((await as(null).patch(url, { body: 'hijack' })).statusCode).toBe(401);
    expect((await as(alice).patch(url, { body: '' })).statusCode).toBe(400);
    const same = await as(alice).patch(url, { body: 'Typo hree' });
    expect(same.json<Comment>().editedAt).toBeNull();
    const fixed = await as(alice).patch(url, { body: 'Typo here' });
    expect(fixed.json<Comment>()).toMatchObject({ body: 'Typo here' });
    expect(fixed.json<Comment>().editedAt).not.toBeNull();
    expect((await as(alice).patch(`/v1/comments/${MISSING}`, { body: 'x' })).statusCode).toBe(404);
  });

  it('lets the author or the review owner delete, and nobody else', async () => {
    const { author, alice, bob, review } = await setup();
    const aliceComment = await comment(alice, review.id, 'Mine');
    const bobComment = await comment(bob, review.id, 'His');
    expect((await as(bob).del(`/v1/comments/${aliceComment.id}`)).statusCode).toBe(404);
    expect((await as(null).del(`/v1/comments/${aliceComment.id}`)).statusCode).toBe(401);
    expect((await as(alice).del(`/v1/comments/${aliceComment.id}`)).statusCode).toBe(204);
    expect((await as(alice).del(`/v1/comments/${aliceComment.id}`)).statusCode).toBe(204); // idempotent
    expect(await countOf(null, review.id)).toBe(1);
    // The review's author moderates their own thread.
    expect((await as(author).del(`/v1/comments/${bobComment.id}`)).statusCode).toBe(204);
    expect(await countOf(null, review.id)).toBe(0);
    expect((await threadOf(null, review.id)).items).toEqual([]);
    expect((await as(alice).del(`/v1/comments/${MISSING}`)).statusCode).toBe(404);
  });

  it('erases the text and keeps a placeholder only while replies depend on it', async () => {
    const { alice, bob, review } = await setup();
    const top = await comment(alice, review.id, 'Secret words');
    const reply = await comment(bob, review.id, 'An answer', top.id);
    await as(alice).del(`/v1/comments/${top.id}`);
    const thread = await threadOf(null, review.id);
    expect(thread.items).toHaveLength(1);
    expect(thread.items[0]).toMatchObject({
      id: top.id,
      deleted: true,
      body: null,
      author: null,
      replyCount: 1,
    });
    expect((await as(null).get(`/v1/reviews/${review.id}/comments`)).body).not.toContain('Secret');
    expect((await repliesOf(null, top.id)).items.map((item) => item.id)).toEqual([reply.id]);
    const [row] = await sql<{ body: string }>(`SELECT body FROM comments WHERE id = $1`, [top.id]);
    expect(row!.body).toBe('');
    // No replying to, editing or liking a deleted comment.
    expect(
      (await as(bob).post(`/v1/reviews/${review.id}/comments`, { body: 'x', parentId: top.id }))
        .statusCode,
    ).toBe(404);
    expect((await as(alice).patch(`/v1/comments/${top.id}`, { body: 'back' })).statusCode).toBe(
      404,
    );
    expect((await as(bob).post(`/v1/comments/${top.id}/like`)).statusCode).toBe(404);
    // Once the last reply goes, the placeholder goes with it.
    await as(bob).del(`/v1/comments/${reply.id}`);
    expect((await threadOf(null, review.id)).items).toEqual([]);
    await sql(`UPDATE comments SET deleted_at = now() - interval '31 days' WHERE review_id = $1`, [
      review.id,
    ]);
    await ctx().app.services.reviews.maintain();
    const rows = await sql(`SELECT id FROM comments WHERE review_id = $1`, [review.id]);
    expect(rows).toEqual([]);
  });
});

describe('comment likes', () => {
  it('likes idempotently with an exact count, and not your own', async () => {
    const { alice, bob, review } = await setup();
    const mine = await comment(alice, review.id, 'Liked?');
    const like = () => as(bob).post(`/v1/comments/${mine.id}/like`);
    expect((await like()).json()).toEqual({ liked: true, likeCount: 1 });
    expect((await like()).json()).toEqual({ liked: true, likeCount: 1 });
    const seen = (await threadOf(bob, review.id)).items[0]!;
    expect(seen).toMatchObject({ likeCount: 1, likedByMe: true });
    expect((await threadOf(null, review.id)).items[0]).toMatchObject({
      likeCount: 1,
      likedByMe: false,
    });
    expect((await as(bob).del(`/v1/comments/${mine.id}/like`)).json()).toEqual({
      liked: false,
      likeCount: 0,
    });
    expect((await as(bob).del(`/v1/comments/${mine.id}/like`)).json()).toEqual({
      liked: false,
      likeCount: 0,
    });
    const own = await as(alice).post(`/v1/comments/${mine.id}/like`);
    expect(own.statusCode).toBe(400);
    expect(errorOf(own).code).toBe('own_content');
    expect((await as(null).post(`/v1/comments/${mine.id}/like`)).statusCode).toBe(401);
    expect((await as(bob).post(`/v1/comments/${MISSING}/like`)).statusCode).toBe(404);
  });

  it('counts exactly under concurrent likes', async () => {
    const { alice, review } = await setup();
    const mine = await comment(alice, review.id, 'Popular');
    const fans = await Promise.all(Array.from({ length: 10 }, () => signup(ctx().app)));
    await Promise.all(fans.map((fan) => as(fan).post(`/v1/comments/${mine.id}/like`)));
    await Promise.all(fans.map((fan) => as(fan).post(`/v1/comments/${mine.id}/like`)));
    expect((await threadOf(null, review.id)).items[0]!.likeCount).toBe(10);
  });
});

describe('who sees comments', () => {
  it('hides a deleted review’s conversation', async () => {
    const { author, alice, review } = await setup();
    const mine = await comment(alice, review.id, 'Before deletion');
    await as(author).del(`/v1/reviews/${review.id}`);
    expect((await as(null).get(`/v1/reviews/${review.id}/comments`)).statusCode).toBe(404);
    expect((await as(null).get(`/v1/comments/${mine.id}/replies`)).statusCode).toBe(404);
    expect(
      (await as(alice).post(`/v1/reviews/${review.id}/comments`, { body: 'x' })).statusCode,
    ).toBe(404);
    expect((await as(alice).post(`/v1/comments/${mine.id}/like`)).statusCode).toBe(404);
    // The commenter can still remove their own words.
    expect((await as(alice).del(`/v1/comments/${mine.id}`)).statusCode).toBe(204);
  });

  it('follows the review: hidden profiles and blocks hide the thread', async () => {
    const { author, alice, bob, review } = await setup();
    await comment(alice, review.id, 'Visible to some');
    await as(author).patch('/v1/me/settings', { profileVisibility: 'private' });
    expect((await as(bob).get(`/v1/reviews/${review.id}/comments`)).statusCode).toBe(404);
    expect((await as(author).get(`/v1/reviews/${review.id}/comments`)).statusCode).toBe(200);
    await as(author).patch('/v1/me/settings', { profileVisibility: 'public' });
    await as(author).post(`/v1/users/${alice.username}/block`);
    expect((await as(alice).get(`/v1/reviews/${review.id}/comments`)).statusCode).toBe(404);
    expect((await as(bob).get(`/v1/reviews/${review.id}/comments`)).statusCode).toBe(200);
  });

  it('leaves out comments by people the viewer cannot see', async () => {
    const { alice, bob, review } = await setup();
    const [visible, blocked, privateAuthor, gone] = [
      await comment(alice, review.id, 'Open comment'),
      await comment(bob, review.id, 'From someone blocked'),
      await comment(await signup(ctx().app), review.id, 'Private commenter'),
      await comment(await signup(ctx().app), review.id, 'Gone commenter'),
    ];
    // alice blocks bob, hides the private commenter's profile, and one account goes away.
    await as(alice).post(`/v1/users/${bob.username}/block`);
    await sql(
      `UPDATE users SET status = 'deactivated' WHERE id = (SELECT author_id FROM comments WHERE id = $1)`,
      [gone.id],
    );
    await sql(
      `INSERT INTO user_settings (user_id, profile_visibility)
       SELECT author_id, 'private' FROM comments WHERE id = $1
       ON CONFLICT (user_id) DO UPDATE SET profile_visibility = 'private'`,
      [privateAuthor.id],
    );
    const seen = (await threadOf(alice, review.id)).items.map((item) => item.id);
    expect(seen).toEqual([visible.id]);
    expect(blocked.id).not.toBe(visible.id);
    // Anyone else still sees the blocked person's comment (blocks are personal).
    const other = await signup(ctx().app);
    expect((await threadOf(other, review.id)).items.map((item) => item.id)).toEqual([
      visible.id,
      blocked.id,
    ]);
  });
});
