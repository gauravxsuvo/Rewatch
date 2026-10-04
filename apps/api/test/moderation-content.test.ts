import type { Comment, List, MediaStats, Notification, Page, Review } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import type { SignedUpUser } from './support/auth';
import { moderationFor } from './support/moderation';

const ctx = useTestApp();
const m = moderationFor(ctx);
const { as, sql } = m;

const sessionOf = (user: SignedUpUser) => as(user);

const get = async <T>(user: SignedUpUser | null, url: string, status = 200): Promise<T> => {
  const res = await as(user).get(url);
  expect(res.statusCode, `${url}: ${res.body}`).toBe(status);
  return res.json<T>();
};

const statsOf = (mediaId: string) => get<MediaStats>(null, `/v1/media/${mediaId}/stats`);

const hide = (mod: SignedUpUser, entityType: string, entityId: string, extra = {}) =>
  m.act(mod, { action: 'hide', entityType, entityId, ...extra });
const remove = (mod: SignedUpUser, entityType: string, entityId: string, extra = {}) =>
  m.act(mod, { action: 'remove', entityType, entityId, message: 'Against the rules.', ...extra });
const restore = (mod: SignedUpUser, entityType: string, entityId: string) =>
  m.act(mod, { action: 'restore', entityType, entityId });

describe('a review', () => {
  it('disappears for everyone but its author when hidden, and comes back when restored', async () => {
    const [ann, bob, cy] = await m.users(3);
    const mod = await m.staff();
    await m.follow(cy!, ann!);
    const review = await m.review(ann!, { body: 'My considered opinion' });
    const mediaId = review.media.id;
    await m.likeReview(bob!, review.id);
    expect((await statsOf(mediaId)).reviewCount).toBe(1);
    const feedBefore = await sessionOf(cy!).get('/v1/feed');
    expect(feedBefore.body).toContain(review.id);

    await m.reportOk(bob!, 'review', review.id, 'spam');
    const done = await hide(mod, 'review', review.id, {
      category: 'spam',
      message: 'Looks like spam.',
    });
    expect(done).toMatchObject({ action: 'hide', resolvedReports: 1, target: { id: ann!.id } });

    // Everyone else: gone, everywhere.
    for (const who of [bob!, cy!, null]) {
      expect((await as(who).get(`/v1/reviews/${review.id}`)).statusCode).toBe(404);
    }
    const onWork = await get<Page<Review>>(bob!, `/v1/media/${mediaId}/reviews`);
    expect(onWork.items).toEqual([]);
    const onProfile = await get<Page<Review>>(bob!, `/v1/users/${ann!.username}/reviews`);
    expect(onProfile.items).toEqual([]);
    expect((await as(cy!).get('/v1/feed')).body).not.toContain(review.id);
    expect((await statsOf(mediaId)).reviewCount).toBe(0);
    expect((await as(bob!).post(`/v1/reviews/${review.id}/like`)).statusCode).toBe(404);
    expect(
      (await as(bob!).post(`/v1/reviews/${review.id}/comments`, { body: 'Hi' })).statusCode,
    ).toBe(404);

    // The author: still theirs, with the notice, and their text.
    const own = await get<Review>(ann!, `/v1/reviews/${review.id}`);
    expect(own.body).toBe('My considered opinion');
    expect(own.moderation).toMatchObject({
      state: 'hidden',
      category: 'spam',
      message: 'Looks like spam.',
    });
    const mine = await get<Page<Review>>(ann!, `/v1/me/reviews?mediaId=${mediaId}`);
    expect(mine.items.map((item) => item.moderation?.state)).toEqual(['hidden']);
    const ownProfile = await get<Page<Review>>(ann!, `/v1/users/${ann!.username}/reviews`);
    expect(ownProfile.items.map((item) => item.id)).toEqual([review.id]);
    expect(ownProfile.items[0]!.moderation!.state).toBe('hidden');

    // And back.
    await restore(mod, 'review', review.id);
    const back = await get<Review>(bob!, `/v1/reviews/${review.id}`);
    expect(back.moderation).toBeNull();
    expect(back.body).toBe('My considered opinion');
    expect((await get<Review>(ann!, `/v1/reviews/${review.id}`)).moderation).toBeNull();
    expect((await statsOf(mediaId)).reviewCount).toBe(1);
    expect((await as(cy!).get('/v1/feed')).body).toContain(review.id);
  });

  it('withholds a removed review’s text from its author too, but keeps their notice', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!, { body: 'Text that must go' });
    await remove(mod, 'review', review.id, { category: 'hate', message: 'Hateful.' });

    const own = await get<Review>(ann!, `/v1/reviews/${review.id}`);
    expect(own.body).toBeNull();
    expect(own.shielded).toBe(false);
    expect(own.moderation).toMatchObject({
      state: 'removed',
      category: 'hate',
      message: 'Hateful.',
    });
    const everywhere = [
      (await as(ann!).get(`/v1/me/reviews?mediaId=${review.media.id}`)).body,
      (await as(ann!).get(`/v1/users/${ann!.username}/reviews`)).body,
      (await as(ann!).get('/v1/notifications')).body,
    ].join('\n');
    expect(everywhere).not.toContain('Text that must go');
    expect((await as(bob!).get(`/v1/reviews/${review.id}`)).statusCode).toBe(404);
  });

  it('cannot be edited by its author while moderated, only deleted — and not counted out twice', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    const mediaId = review.media.id;
    await m.review(bob!, { mediaId });
    expect((await statsOf(mediaId)).reviewCount).toBe(2);
    await hide(mod, 'review', review.id);
    expect((await statsOf(mediaId)).reviewCount).toBe(1);

    for (const state of ['hidden', 'removed']) {
      if (state === 'removed') await remove(mod, 'review', review.id);
      const edit = await as(ann!).patch(`/v1/reviews/${review.id}`, { body: 'Cleaned up' });
      expect(edit.statusCode).toBe(409);
      expect(edit.json().error.code).toBe('content_moderated');
    }
    // Writing a second review of the work is no way round it.
    const again = await as(ann!).post('/v1/reviews', { mediaId, body: 'Again' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('review_exists');

    expect((await as(ann!).del(`/v1/reviews/${review.id}`)).statusCode).toBe(204);
    expect((await statsOf(mediaId)).reviewCount).toBe(1);
    expect((await as(ann!).get(`/v1/reviews/${review.id}`)).statusCode).toBe(404);
    // After deleting, a fresh review is welcome.
    expect((await as(ann!).post('/v1/reviews', { mediaId, body: 'A new start' })).statusCode).toBe(
      201,
    );
    expect((await statsOf(mediaId)).reviewCount).toBe(2);
    // The deleted one cannot be restored.
    const res = await m.actRaw(mod, {
      action: 'restore',
      entityType: 'review',
      entityId: review.id,
    });
    expect(res.statusCode).toBe(409);
  });

  it('moves between states one valid step at a time; the count follows visibility, not the number of steps', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const review = await m.review(ann!);
    const mediaId = review.media.id;
    const count = async () => (await statsOf(mediaId)).reviewCount;
    const refused = async (action: string) => {
      const res = await m.actRaw(mod, {
        action,
        entityType: 'review',
        entityId: review.id,
        message: 'x',
      });
      expect(res.statusCode, action).toBe(409);
      expect(res.json().error.code).toBe('moderation_conflict');
    };

    await refused('restore'); // already visible
    expect(await count()).toBe(1);
    await hide(mod, 'review', review.id);
    expect(await count()).toBe(0);
    await refused('hide');
    await remove(mod, 'review', review.id); // escalate
    expect(await count()).toBe(0);
    await refused('remove');
    await hide(mod, 'review', review.id); // and back down
    expect(await count()).toBe(0);
    await restore(mod, 'review', review.id);
    expect(await count()).toBe(1);
    await refused('restore');
    expect(await m.column('reviews', review.id, 'moderation_state')).toBe('visible');
  });

  it('closes the open reports it answers, and the case leaves the queue', async () => {
    const [ann, bob, cy] = await m.users(3);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    await m.reportOk(cy!, 'review', review.id);
    const done = await hide(mod, 'review', review.id);
    expect(done.resolvedReports).toBe(2);
    const rows = await sql<{ status: string; action_id: string; resolved_at: string }>(
      `SELECT status, action_id, resolved_at FROM reports WHERE entity_id = $1`,
      [review.id],
    );
    expect(rows.map((row) => row.status)).toEqual(['actioned', 'actioned']);
    expect(new Set(rows.map((row) => row.action_id))).toEqual(new Set([done.id]));
    expect((await m.cases(mod, '?limit=100')).items.map((item) => item.entityId)).not.toContain(
      review.id,
    );
    // A hidden thing cannot be reported: nobody but its author can open it.
    const late = await m.report(bob!, {
      entityType: 'review',
      entityId: review.id,
      reason: 'spam',
    });
    expect(late.statusCode).toBe(404);
  });

  it('dismissing closes the reports and leaves the review alone', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    const done = await m.act(mod, {
      action: 'dismiss',
      entityType: 'review',
      entityId: review.id,
      note: 'Fine as it is.',
    });
    expect(done).toMatchObject({ action: 'dismiss', resolvedReports: 1, target: { id: ann!.id } });
    expect(await m.column('reviews', review.id, 'moderation_state')).toBe('visible');
    const rows = await sql<{ status: string }>(`SELECT status FROM reports WHERE entity_id = $1`, [
      review.id,
    ]);
    expect(rows).toEqual([{ status: 'dismissed' }]);
    // Nobody is told of a dismissal, and a second dismissal has nothing to close.
    expect((await get<Page<Notification>>(ann!, '/v1/notifications')).items).toEqual([]);
    const again = await m.actRaw(mod, {
      action: 'dismiss',
      entityType: 'review',
      entityId: review.id,
    });
    expect(again.statusCode).toBe(409);
  });

  it('can be dismissed even when the thing is gone, so no case is stuck', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    await sql(`DELETE FROM reviews WHERE id = $1`, [review.id]);
    const done = await m.act(mod, { action: 'dismiss', entityType: 'review', entityId: review.id });
    expect(done.resolvedReports).toBe(1);
    expect(done.target!.id).toBe(ann!.id);
  });

  it('is nothing to act on when it does not exist', async () => {
    const mod = await m.staff();
    const res = await m.actRaw(mod, {
      action: 'hide',
      entityType: 'review',
      entityId: '00000000-0000-7000-8000-000000000000',
    });
    expect(res.statusCode).toBe(404);
  });

  it('tells the author with a notice that has no person behind it and cannot be turned off', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.likeReview(bob!, review.id);
    expect((await m.items(ann!)).map((item) => item.type)).toEqual(['review_like']);
    const switchOff = await as(ann!).patch('/v1/me/notification-preferences', {
      items: [{ type: 'moderation', inApp: false }],
    });
    expect(switchOff.statusCode).toBe(400);

    await hide(mod, 'review', review.id, {
      category: 'spoilers',
      message: 'Mark spoilers, please.',
    });
    // The like is about something nobody can open now: it is hidden; the notice is the news.
    const [notice] = await m.items(ann!);
    expect(notice).toMatchObject({
      type: 'moderation',
      action: 'hide',
      category: 'spoilers',
      message: 'Mark spoilers, please.',
      actors: [],
      actorCount: 0,
      read: false,
      until: null,
    });
    expect((notice as Extract<Notification, { type: 'moderation' }>).subject).toMatchObject({
      kind: 'review',
      label: expect.stringContaining('Review of'),
      path: `/@${ann!.username}/review/${review.id}`,
    });
    expect(await m.items(ann!)).toHaveLength(1);
    expect(await m.unread(ann!)).toEqual({ count: 1, capped: false });

    // Restoring brings the like back beside a second notice.
    await restore(mod, 'review', review.id);
    expect((await m.items(ann!)).map((item) => item.type).sort()).toEqual([
      'moderation',
      'moderation',
      'review_like',
    ]);

    // Only its person ever sees it, and only they can read it.
    expect(await m.items(bob!)).toEqual([]);
    const ids = (await m.items(ann!)).map((item) => item.id);
    await m.markRead(bob!, { ids });
    expect(await m.unread(ann!)).toEqual({ count: 3, capped: false });
    await m.markRead(ann!, { ids });
    expect(await m.unread(ann!)).toEqual({ count: 0, capped: false });
  });

  it('keeps counts right when moderators and the author act at the same moment', async () => {
    const mod = await m.staff();
    const other = await m.staff();
    for (let round = 0; round < 6; round += 1) {
      const [ann] = await m.users(1);
      const review = await m.review(ann!);
      const mediaId = review.media.id;
      const before = (await statsOf(mediaId)).reviewCount;
      const results = await Promise.all([
        m.actRaw(mod, { action: 'hide', entityType: 'review', entityId: review.id }),
        m.actRaw(other, { action: 'hide', entityType: 'review', entityId: review.id }),
        as(ann!).del(`/v1/reviews/${review.id}`),
      ]);
      const statuses = results.map((res) => res.statusCode).sort();
      // The author's delete always works; of two hides at most one does.
      expect(results[2]!.statusCode, JSON.stringify(statuses)).toBe(204);
      expect(statuses.filter((status) => status === 200).length).toBeLessThanOrEqual(1);
      // Whatever the order, the review is out of the count exactly once.
      expect((await statsOf(mediaId)).reviewCount, JSON.stringify(statuses)).toBe(before - 1);
    }
  });

  it('is counted by the nightly repair as visible reviews only', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    const mediaId = review.media.id;
    await m.review(bob!, { mediaId });
    await hide(mod, 'review', review.id);
    await sql(`UPDATE media_stats SET review_count = 99 WHERE media_id = $1`, [mediaId]);
    await ctx().app.services.reviews.maintain();
    expect((await statsOf(mediaId)).reviewCount).toBe(1);
  });
});

describe('a comment', () => {
  async function thread() {
    const [ann, bob, cy, dee] = await m.users(4);
    const mod = await m.staff();
    const review = await m.review(ann!);
    return { ann: ann!, bob: bob!, cy: cy!, dee: dee!, mod, review };
  }

  const comments = (user: SignedUpUser | null, reviewId: string) =>
    get<Page<Comment>>(user, `/v1/reviews/${reviewId}/comments`);
  const replies = (user: SignedUpUser | null, commentId: string) =>
    get<Page<Comment>>(user, `/v1/comments/${commentId}/replies`);
  const countOf = async (reviewId: string) =>
    (await get<Review>(null, `/v1/reviews/${reviewId}`)).commentCount;

  it('is gone for others when hidden (no replies), seen by its author with a notice, and counted out', async () => {
    const { bob, cy, mod, review, ann } = await thread();
    const comment = await m.comment(bob, { review: review.id }, 'Rude comment');
    await m.comment(cy, { review: review.id }, 'Fine comment');
    expect(await countOf(review.id)).toBe(2);

    await hide(mod, 'comment', comment.id, { category: 'harassment', message: 'Be kind.' });
    expect(await countOf(review.id)).toBe(1);
    for (const who of [ann, cy, null]) {
      expect((await comments(who, review.id)).items.map((item) => item.body)).toEqual([
        'Fine comment',
      ]);
    }
    const own = (await comments(bob, review.id)).items.find((item) => item.id === comment.id)!;
    expect(own).toMatchObject({
      body: 'Rude comment',
      author: { username: bob.username },
      moderation: { state: 'hidden', category: 'harassment', message: 'Be kind.' },
    });
    expect((await as(cy).post(`/v1/comments/${comment.id}/like`)).statusCode).toBe(404);

    await restore(mod, 'comment', comment.id);
    expect(await countOf(review.id)).toBe(2);
    expect((await comments(cy, review.id)).items.map((item) => item.body)).toEqual([
      'Rude comment',
      'Fine comment',
    ]);
  });

  it('stays as a placeholder when it has replies, and the replies keep their place', async () => {
    const { bob, cy, dee, mod, review } = await thread();
    const parent = await m.comment(bob, { review: review.id }, 'Rude top-level comment');
    await m.comment(cy, { review: review.id }, 'A calm reply', parent.id);
    await remove(mod, 'comment', parent.id, { category: 'harassment', message: 'Not on.' });

    for (const who of [cy, dee, null]) {
      const [placeholder] = (await comments(who, review.id)).items;
      expect(placeholder).toMatchObject({
        id: parent.id,
        author: null,
        body: null,
        deleted: false,
        likeCount: 0,
        replyCount: 1,
        // Others learn that it was moderated, not what the moderators told its author.
        moderation: { state: 'removed', category: null, message: null },
      });
      expect(JSON.stringify(placeholder)).not.toContain('Not on.');
      expect((await replies(who, parent.id)).items.map((item) => item.body)).toEqual([
        'A calm reply',
      ]);
    }
    // Its author reads their notice, without the text (removed).
    const [own] = (await comments(bob, review.id)).items;
    expect(own).toMatchObject({
      id: parent.id,
      body: null,
      author: { username: bob.username },
      moderation: { state: 'removed', message: 'Not on.' },
    });
    // Nobody can reply under it any more.
    const reply = await as(dee).post(`/v1/reviews/${review.id}/comments`, {
      body: 'Hm',
      parentId: parent.id,
    });
    expect(reply.statusCode).toBe(404);
  });

  it('hides a reply from others but shows its author their own, under a parent that is fine', async () => {
    const { bob, cy, mod, review } = await thread();
    const parent = await m.comment(cy, { review: review.id }, 'Parent');
    const reply = await m.comment(bob, { review: review.id }, 'Bad reply', parent.id);
    await hide(mod, 'comment', reply.id, { message: 'Too much.' });

    expect((await comments(cy, review.id)).items[0]!.replyCount).toBe(0);
    expect((await replies(cy, parent.id)).items).toEqual([]);
    expect((await replies(null, parent.id)).items).toEqual([]);
    const own = (await replies(bob, parent.id)).items;
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      body: 'Bad reply',
      moderation: { state: 'hidden', message: 'Too much.' },
    });
  });

  it('cannot be edited while moderated, can be deleted, and the thread count is not reduced twice', async () => {
    const { ann, bob, cy, mod, review } = await thread();
    const comment = await m.comment(bob, { review: review.id }, 'Rude');
    await m.comment(cy, { review: review.id }, 'Fine');
    const other = await m.comment(cy, { review: review.id }, 'Also rude');
    expect(await countOf(review.id)).toBe(3);
    await hide(mod, 'comment', comment.id);
    await hide(mod, 'comment', other.id);
    expect(await countOf(review.id)).toBe(1);

    const edit = await as(bob).patch(`/v1/comments/${comment.id}`, { body: 'Nicer' });
    expect(edit.statusCode).toBe(409);
    expect(edit.json().error.code).toBe('content_moderated');

    expect((await as(bob).del(`/v1/comments/${comment.id}`)).statusCode).toBe(204);
    // The owner of the review may clear a moderated comment from their thread too.
    expect((await as(ann).del(`/v1/comments/${other.id}`)).statusCode).toBe(204);
    expect(await countOf(review.id)).toBe(1);
    const res = await m.actRaw(mod, {
      action: 'restore',
      entityType: 'comment',
      entityId: comment.id,
    });
    expect(res.statusCode).toBe(409);
  });

  it('is counted by the nightly repair as visible comments only', async () => {
    const { bob, cy, mod, review } = await thread();
    const comment = await m.comment(bob, { review: review.id }, 'Rude');
    await m.comment(cy, { review: review.id }, 'Fine');
    await hide(mod, 'comment', comment.id);
    await sql(`UPDATE reviews SET comment_count = 7 WHERE id = $1`, [review.id]);
    await ctx().app.services.reviews.maintain();
    expect(await countOf(review.id)).toBe(1);
  });

  it('is not a way to read a hidden review: its comments go with it', async () => {
    const { bob, mod, review, ann } = await thread();
    await m.comment(bob, { review: review.id }, 'Under a review');
    await hide(mod, 'review', review.id);
    expect((await as(bob).get(`/v1/reviews/${review.id}/comments`)).statusCode).toBe(404);
    expect((await as(ann).get(`/v1/reviews/${review.id}/comments`)).statusCode).toBe(404);
  });

  it('hides the notifications it caused', async () => {
    const { ann, bob, mod, review } = await thread();
    const comment = await m.comment(bob, { review: review.id }, 'Rude comment on your review');
    expect((await m.items(ann)).map((item) => item.type)).toContain('comment');
    await hide(mod, 'comment', comment.id);
    expect((await m.items(ann)).map((item) => item.type)).not.toContain('comment');
    await restore(mod, 'comment', comment.id);
    expect((await m.items(ann)).map((item) => item.type)).toContain('comment');
  });

  it('on a list, behaves the same', async () => {
    const [ann, bob, cy] = await m.users(3);
    const mod = await m.staff();
    const list = await m.makeList(ann!);
    const comment = await m.comment(bob!, { list: list.id }, 'Rude');
    await m.comment(cy!, { list: list.id }, 'Fine');
    expect((await get<List>(null, `/v1/lists/${list.id}`)).commentCount).toBe(2);
    await hide(mod, 'comment', comment.id);
    expect((await get<List>(null, `/v1/lists/${list.id}`)).commentCount).toBe(1);
    const seen = await get<Page<Comment>>(cy!, `/v1/lists/${list.id}/comments`);
    expect(seen.items.map((item) => item.body)).toEqual(['Fine']);
    const own = await get<Page<Comment>>(bob!, `/v1/lists/${list.id}/comments`);
    expect(own.items.map((item) => item.moderation?.state ?? null)).toEqual(['hidden', null]);
    await restore(mod, 'comment', comment.id);
    expect((await get<List>(null, `/v1/lists/${list.id}`)).commentCount).toBe(2);
  });
});

describe('a list', () => {
  it('disappears for everyone but its owner when hidden, and comes back when restored', async () => {
    const [ann, bob, cy] = await m.users(3);
    const mod = await m.staff();
    await m.follow(cy!, ann!);
    const film = await m.works.film();
    const list = await m.makeList(ann!, { title: 'Hot takes', description: 'My description' });
    expect((await as(ann!).post(`/v1/lists/${list.id}/items`, { mediaId: film })).statusCode).toBe(
      201,
    );
    await m.reportOk(bob!, 'list', list.id, 'spam');
    await hide(mod, 'list', list.id, { category: 'spam', message: 'Spammy.' });

    const path = `/v1/users/${ann!.username}/lists/${list.slug}`;
    for (const who of [bob!, cy!, null]) {
      expect((await as(who).get(`/v1/lists/${list.id}`)).statusCode).toBe(404);
      expect((await as(who).get(path)).statusCode).toBe(404);
      expect((await as(who).get(`/v1/lists/${list.id}/items`)).statusCode).toBe(404);
    }
    expect((await get<Page<List>>(bob!, `/v1/users/${ann!.username}/lists`)).items).toEqual([]);
    expect((await get<Page<List>>(bob!, `/v1/media/${film}/lists`)).items).toEqual([]);
    expect((await as(bob!).post(`/v1/lists/${list.id}/like`)).statusCode).toBe(404);
    expect((await as(bob!).post(`/v1/lists/${list.id}/save`)).statusCode).toBe(404);
    expect((await as(bob!).post(`/v1/lists/${list.id}/comments`, { body: 'Hi' })).statusCode).toBe(
      404,
    );
    expect((await as(cy!).get('/v1/feed')).body).not.toContain(list.id);

    const own = await get<List>(ann!, path);
    expect(own).toMatchObject({
      id: list.id,
      description: 'My description',
      moderation: { state: 'hidden', category: 'spam', message: 'Spammy.' },
    });
    expect((await get<List>(ann!, `/v1/lists/${list.id}`)).moderation!.state).toBe('hidden');
    const ownProfile = await get<Page<List>>(ann!, `/v1/users/${ann!.username}/lists`);
    expect(ownProfile.items.map((item) => item.id)).toEqual([list.id]);
    // The "add to a list" picker offers only lists that can be changed.
    expect((await get<Page<{ list: List }>>(ann!, `/v1/me/lists?mediaId=${film}`)).items).toEqual(
      [],
    );

    await restore(mod, 'list', list.id);
    const back = await get<List>(bob!, `/v1/lists/${list.id}`);
    expect(back.moderation).toBeNull();
    expect(
      (await get<Page<List>>(bob!, `/v1/media/${film}/lists`)).items.map((item) => item.id),
    ).toEqual([list.id]);
  });

  it('withholds a removed list’s description from its owner; the title stays so they know which it is', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const list = await m.makeList(ann!, { title: 'A list', description: 'Bad description' });
    await remove(mod, 'list', list.id);
    const own = await get<List>(ann!, `/v1/lists/${list.id}`);
    expect(own).toMatchObject({
      title: 'A list',
      description: null,
      moderation: { state: 'removed' },
    });
  });

  it('cannot be edited or added to while moderated, can be deleted', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const film = await m.works.film();
    const list = await m.makeList(ann!);
    await hide(mod, 'list', list.id);
    const attempts = [
      as(ann!).patch(`/v1/lists/${list.id}`, { title: 'Clean title', visibility: 'public' }),
      as(ann!).post(`/v1/lists/${list.id}/items`, { mediaId: film }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().error.code).toBe('content_moderated');
    }
    expect((await as(ann!).del(`/v1/lists/${list.id}`)).statusCode).toBe(204);
    expect((await as(ann!).get(`/v1/lists/${list.id}`)).statusCode).toBe(404);
  });

  it('even a private list can be moderated, and its owner is told', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const list = await m.makeList(ann!, { visibility: 'private' });
    await hide(mod, 'list', list.id, { message: 'Private or not, no.' });
    expect((await get<List>(ann!, `/v1/lists/${list.id}`)).moderation!.state).toBe('hidden');
    expect((await m.items(ann!)).map((item) => item.type)).toEqual(['moderation']);
  });

  it('hides the notifications about it (likes, saves) while it is hidden', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const list = await m.makeList(ann!);
    expect((await as(bob!).post(`/v1/lists/${list.id}/like`)).statusCode).toBe(200);
    expect((await m.items(ann!)).map((item) => item.type)).toEqual(['list_like']);
    await hide(mod, 'list', list.id);
    expect((await m.items(ann!)).map((item) => item.type)).toEqual(['moderation']);
    await restore(mod, 'list', list.id);
    expect((await m.items(ann!)).map((item) => item.type).sort()).toEqual([
      'list_like',
      'moderation',
      'moderation',
    ]);
  });
});

describe('what a decision must say', () => {
  it('needs the right kind of thing and the words the person is owed', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const review = await m.review(ann!);
    const bad = [
      { action: 'remove', entityType: 'review', entityId: review.id }, // no message
      { action: 'warn', entityType: 'user', entityId: ann!.id }, // no message
      { action: 'hide', entityType: 'user', entityId: ann!.id }, // content action on a person
      { action: 'warn', entityType: 'review', entityId: review.id }, // person action on content
      { action: 'suspend', entityType: 'user', entityId: ann!.id, message: 'x' }, // no end
      { action: 'hide', entityType: 'review', entityId: review.id, until: m.days(1) }, // only a suspension ends
      { action: 'hide', entityType: 'review', entityId: review.id, category: 'boring' },
      { action: 'hide', entityType: 'review', entityId: review.id, message: 'x'.repeat(1001) },
      { action: 'hide', entityType: 'review', entityId: review.id, note: 'x'.repeat(2001) },
      { action: 'explode', entityType: 'review', entityId: review.id },
      { action: 'hide', entityType: 'review', entityId: review.id, extra: 1 },
    ];
    for (const body of bad) {
      const res = await as(mod).post('/v1/admin/actions', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(await m.column('reviews', review.id, 'moderation_state')).toBe('visible');
    expect(await sql(`SELECT 1 FROM moderation_actions WHERE entity_id = $1`, [review.id])).toEqual(
      [],
    );
  });
});
