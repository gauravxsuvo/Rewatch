import type { Comment, List, Page } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

const errorCode = (res: { json: () => unknown }) =>
  (res.json() as { error: { code: string } }).error.code;

async function makeList(owner: SignedUpUser, visibility = 'public'): Promise<List> {
  const res = await as(owner).post('/v1/lists', { title: 'Talk about it', visibility });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<List>();
}

async function comment(
  user: SignedUpUser,
  list: string,
  body: string,
  parentId?: string,
): Promise<Comment> {
  const res = await as(user).post(`/v1/lists/${list}/comments`, { body, parentId });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Comment>();
}

const threadOf = async (viewer: SignedUpUser | null, list: string, query = '') =>
  (await as(viewer).get(`/v1/lists/${list}/comments${query}`)).json<Page<Comment>>();
/** The stored comment count (read from the row, so it works for private lists too). */
const countOf = async (list: string) =>
  (
    await sql<{ comment_count: number }>(`SELECT comment_count FROM lists WHERE id = $1`, [list])
  )[0]!.comment_count;

describe('comments on a list', () => {
  it('lets anyone who can see a list comment and reply, oldest first, with one level of replies', async () => {
    const [owner, one, two] = await Promise.all(Array.from({ length: 3 }, () => signup(ctx().app)));
    const list = await makeList(owner!);
    const first = await comment(one!, list.id, 'First!');
    const second = await comment(two!, list.id, 'Second');
    const reply = await comment(owner!, list.id, 'Thanks both', first.id);
    expect(first).toMatchObject({
      listId: list.id,
      reviewId: null,
      parentId: null,
      body: 'First!',
    });
    expect(reply).toMatchObject({ listId: list.id, parentId: first.id });
    expect(await countOf(list.id)).toBe(3);

    const thread = await threadOf(null, list.id);
    expect(thread.items.map((item) => item.id)).toEqual([first.id, second.id]);
    expect(thread.items[0]).toMatchObject({ replyCount: 1 });
    const replies = (await as(null).get(`/v1/comments/${first.id}/replies`)).json<Page<Comment>>();
    expect(replies.items.map((item) => item.id)).toEqual([reply.id]);

    // Paging.
    const page = await threadOf(null, list.id, '?limit=1');
    expect(page.items.map((item) => item.id)).toEqual([first.id]);
    const rest = await threadOf(null, list.id, `?limit=1&cursor=${page.nextCursor}`);
    expect(rest.items.map((item) => item.id)).toEqual([second.id]);

    // No replies to replies, and no replies under another list's comment.
    const deep = await as(one!).post(`/v1/lists/${list.id}/comments`, {
      body: 'Deeper',
      parentId: reply.id,
    });
    expect(deep.statusCode).toBe(400);
    expect(errorCode(deep)).toBe('comment_too_deep');
    const other = await makeList(owner!);
    const wrongList = await as(one!).post(`/v1/lists/${other.id}/comments`, {
      body: 'Where?',
      parentId: first.id,
    });
    expect(wrongList.statusCode).toBe(404);
    expect(await countOf(other.id)).toBe(0);
  });

  it('keeps list comments and review comments apart', async () => {
    const [owner, other] = await Promise.all(Array.from({ length: 2 }, () => signup(ctx().app)));
    const film = await works.film();
    const review = (
      await as(owner!).post('/v1/reviews', { mediaId: film, body: 'A review' })
    ).json<{ id: string }>();
    const list = await makeList(owner!);
    const onReview = await as(other!).post(`/v1/reviews/${review.id}/comments`, {
      body: 'On the review',
    });
    const onList = await comment(other!, list.id, 'On the list');
    // A reply cannot hop from one to the other.
    const hop = await as(other!).post(`/v1/lists/${list.id}/comments`, {
      body: 'Across',
      parentId: onReview.json<{ id: string }>().id,
    });
    expect(hop.statusCode).toBe(404);
    const hopBack = await as(other!).post(`/v1/reviews/${review.id}/comments`, {
      body: 'Across',
      parentId: onList.id,
    });
    expect(hopBack.statusCode).toBe(404);
    expect((await threadOf(null, list.id)).items.map((item) => item.body)).toEqual(['On the list']);
    const reviewThread = (await as(null).get(`/v1/reviews/${review.id}/comments`)).json<
      Page<Comment>
    >();
    expect(reviewThread.items.map((item) => item.body)).toEqual(['On the review']);
    // A review id is not a list id.
    expect((await as(null).get(`/v1/lists/${review.id}/comments`)).statusCode).toBe(404);
  });

  it('is enforced by the database: a comment hangs under exactly one thing', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    const film = await works.film();
    const review = (await as(owner).post('/v1/reviews', { mediaId: film, body: 'A review' })).json<{
      id: string;
    }>();
    await expect(
      sql(
        `INSERT INTO comments (author_id, review_id, list_id, body) VALUES ($1, $2, $3, 'both')`,
        [owner.id, review.id, list.id],
      ),
    ).rejects.toThrow(/comments_subject_check/);
    await expect(
      sql(`INSERT INTO comments (author_id, body) VALUES ($1, 'neither')`, [owner.id]),
    ).rejects.toThrow(/comments_subject_check/);
    const top = await comment(owner, list.id, 'Top');
    await expect(
      sql(
        `INSERT INTO comments (author_id, review_id, parent_id, body) VALUES ($1, $2, $3, 'wrong thread')`,
        [owner.id, review.id, top.id],
      ),
    ).rejects.toThrow(/comments_parent_valid|same review, list or discussion/);
  });

  it('is as visible as the list: private is the owner’s, unlisted is for anyone with the link', async () => {
    const [owner, stranger] = await Promise.all(Array.from({ length: 2 }, () => signup(ctx().app)));
    const secret = await makeList(owner!, 'private');
    const link = await makeList(owner!, 'unlisted');
    expect((await as(stranger!).get(`/v1/lists/${secret.id}/comments`)).statusCode).toBe(404);
    expect(
      (await as(stranger!).post(`/v1/lists/${secret.id}/comments`, { body: 'Hello?' })).statusCode,
    ).toBe(404);
    expect(
      (await as(null).post(`/v1/lists/${link.id}/comments`, { body: 'Hello?' })).statusCode,
    ).toBe(401);
    expect((await comment(stranger!, link.id, 'Via the link')).body).toBe('Via the link');
    expect((await threadOf(null, link.id)).items).toHaveLength(1);
    expect((await comment(owner!, secret.id, 'A note to self')).listId).toBe(secret.id);
    expect(
      (await as(stranger!).post(`/v1/lists/${link.id}/comments`, { body: '' })).statusCode,
    ).toBe(400);
  });

  it('hides comments from blocked people and keeps them from commenting', async () => {
    const [owner, friend, pest] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    const list = await makeList(owner!);
    await comment(friend!, list.id, 'Kind words');
    const rude = await comment(pest!, list.id, 'Rude words');
    await as(owner!).post(`/v1/users/${pest!.username}/block`);
    expect((await threadOf(owner!, list.id)).items.map((item) => item.body)).toEqual([
      'Kind words',
    ]);
    expect(
      (await as(pest!).post(`/v1/lists/${list.id}/comments`, { body: 'Hello?' })).statusCode,
    ).toBe(404);
    // A block hides people from each other, not from everyone: others still see the comment.
    expect((await threadOf(friend!, list.id)).items.map((item) => item.body)).toEqual([
      'Kind words',
      'Rude words',
    ]);
    // The blocked person can still take their own comment down.
    expect((await as(pest!).del(`/v1/comments/${rude.id}`)).statusCode).toBe(204);
    expect(await countOf(list.id)).toBe(1);
  });

  it('lets the author and the list’s owner delete, and keeps a placeholder for a comment with replies', async () => {
    const [owner, one, two] = await Promise.all(Array.from({ length: 3 }, () => signup(ctx().app)));
    const list = await makeList(owner!);
    const mine = await comment(one!, list.id, 'Mine');
    const reply = await comment(two!, list.id, 'Reply', mine.id);
    const alone = await comment(two!, list.id, 'Alone');
    expect(await countOf(list.id)).toBe(3);

    // Someone else cannot; the author can; so can the list's owner.
    expect((await as(two!).del(`/v1/comments/${mine.id}`)).statusCode).toBe(404);
    expect((await as(one!).del(`/v1/comments/${mine.id}`)).statusCode).toBe(204);
    expect((await as(one!).del(`/v1/comments/${mine.id}`)).statusCode).toBe(204);
    expect(await countOf(list.id)).toBe(2);
    const thread = await threadOf(null, list.id);
    expect(thread.items.map((item) => [item.id, item.deleted, item.body])).toEqual([
      [mine.id, true, null],
      [alone.id, false, 'Alone'],
    ]);
    expect((await as(owner!).del(`/v1/comments/${reply.id}`)).statusCode).toBe(204);
    expect((await as(owner!).del(`/v1/comments/${alone.id}`)).statusCode).toBe(204);
    expect(await countOf(list.id)).toBe(0);
    // Nothing left but nothing is lost: the placeholder goes once it has no replies.
    expect((await threadOf(null, list.id)).items.map((item) => item.id)).toEqual([]);
  });

  it('lets a commenter take a comment back after the list went private', async () => {
    const [owner, fan] = await Promise.all(Array.from({ length: 2 }, () => signup(ctx().app)));
    const list = await makeList(owner!);
    const mine = await comment(fan!, list.id, 'Hello');
    await as(owner!).patch(`/v1/lists/${list.id}`, { visibility: 'private' });
    expect((await as(fan!).del(`/v1/comments/${mine.id}`)).statusCode).toBe(204);
    expect(await countOf(list.id)).toBe(0);
  });

  it('edits and likes like any comment', async () => {
    const [owner, fan] = await Promise.all(Array.from({ length: 2 }, () => signup(ctx().app)));
    const list = await makeList(owner!);
    const mine = await comment(fan!, list.id, 'Typo');
    const edited = await as(fan!).patch(`/v1/comments/${mine.id}`, { body: 'Fixed' });
    expect(edited.json<Comment>()).toMatchObject({ body: 'Fixed', listId: list.id });
    expect(edited.json<Comment>().editedAt).not.toBeNull();
    expect(
      (await as(owner!).patch(`/v1/comments/${mine.id}`, { body: 'Mine now' })).statusCode,
    ).toBe(404);
    expect((await as(owner!).post(`/v1/comments/${mine.id}/like`)).json()).toEqual({
      liked: true,
      likeCount: 1,
    });
    const own = await as(fan!).post(`/v1/comments/${mine.id}/like`);
    expect(errorCode(own)).toBe('own_content');
    // Liking needs the list to be visible.
    await as(owner!).patch(`/v1/lists/${list.id}`, { visibility: 'private' });
    const third = await signup(ctx().app);
    expect((await as(third).post(`/v1/comments/${mine.id}/like`)).statusCode).toBe(404);
  });

  it('removes old deleted comments with the nightly job', async () => {
    const [owner, fan] = await Promise.all(Array.from({ length: 2 }, () => signup(ctx().app)));
    const list = await makeList(owner!);
    const gone = await comment(fan!, list.id, 'Bye');
    await as(fan!).del(`/v1/comments/${gone.id}`);
    await sql(`UPDATE comments SET deleted_at = now() - interval '31 days' WHERE id = $1`, [
      gone.id,
    ]);
    expect((await ctx().app.services.reviews.maintain()).purged).toBeGreaterThanOrEqual(1);
    const rows = await sql(`SELECT 1 FROM comments WHERE id = $1`, [gone.id]);
    expect(rows).toHaveLength(0);
    expect(await ctx().app.services.lists.maintain()).toBe(0);
  });
});
