import type { Activity, Notification, Page } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { activityFor } from './support/activity';
import { notificationsFor } from './support/notifications';

const ctx = useTestApp();
const n = notificationsFor(ctx);
const { as } = n;

const only = <T extends Notification['type']>(list: Notification[], type: T) =>
  list.filter((item): item is Extract<Notification, { type: T }> => item.type === type);

describe('follows', () => {
  it('tell a person who gained a follower, naming them — and tell the follower nothing', async () => {
    const [ann, bob] = await n.users(2);
    await n.follow(bob!, ann!);

    const [card, ...rest] = await n.items(ann!);
    expect(rest).toEqual([]);
    expect(card).toMatchObject({
      type: 'follow',
      read: false,
      actorCount: 1,
      actors: [{ id: bob!.id, username: bob!.username }],
    });
    expect(await n.items(bob!)).toEqual([]);
    expect(await n.unread(ann!)).toEqual({ count: 1, capped: false });
  });

  it('fold into one unread notification that names the latest people first', async () => {
    const [ann, bob, cy, di] = await n.users(4);
    for (const follower of [bob!, cy!, di!]) {
      await n.follow(follower, ann!);
      await n.pause();
    }
    const items = await n.items(ann!);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'follow', actorCount: 3 });
    expect(items[0]!.actors.map((actor) => actor.id)).toEqual([di!.id, cy!.id, bob!.id]);
    expect(await n.unread(ann!)).toEqual({ count: 1, capped: false });
  });

  it('start a new notification once the last one was read', async () => {
    const [ann, bob, cy] = await n.users(3);
    await n.follow(bob!, ann!);
    await n.readAll(ann!);
    await n.pause();
    await n.follow(cy!, ann!);

    const items = await n.items(ann!);
    expect(items.map((item) => [item.actorCount, item.read])).toEqual([
      [1, false],
      [1, true],
    ]);
    expect(items[0]!.actors[0]!.id).toBe(cy!.id);
  });

  it('are taken back by an unfollow: the person leaves, and the notice goes when nobody is left', async () => {
    const [ann, bob, cy] = await n.users(3);
    await n.follow(bob!, ann!);
    await n.follow(cy!, ann!);
    await as(bob!).del(`/v1/users/${ann!.username}/follow`);

    let [card] = await n.items(ann!);
    expect(card).toMatchObject({ actorCount: 1, actors: [{ id: cy!.id }] });

    await as(cy!).del(`/v1/users/${ann!.username}/follow`);
    expect(await n.items(ann!)).toEqual([]);
    expect(await n.unread(ann!)).toEqual({ count: 0, capped: false });
    // Following again is news again.
    await n.follow(cy!, ann!);
    [card] = await n.items(ann!);
    expect(card).toMatchObject({ type: 'follow', actors: [{ id: cy!.id }] });
  });

  it('go for good when the follower is blocked: unblocking does not bring them back', async () => {
    const [ann, bob, cy] = await n.users(3);
    await n.follow(bob!, ann!);
    await n.follow(cy!, ann!);
    expect((await as(ann!).post(`/v1/users/${bob!.username}/block`)).statusCode).toBe(204);
    expect(await n.items(ann!)).toMatchObject([{ actorCount: 1, actors: [{ id: cy!.id }] }]);
    await as(ann!).del(`/v1/users/${bob!.username}/block`);
    expect(await n.items(ann!)).toMatchObject([{ actorCount: 1, actors: [{ id: cy!.id }] }]);
    expect(
      await n.sql(`SELECT 1 FROM notification_actors WHERE actor_id = $1`, [bob!.id]),
    ).toHaveLength(0);
  });

  it('are not announced twice when a follow is repeated', async () => {
    const [ann, bob] = await n.users(2);
    await n.follow(bob!, ann!);
    await n.follow(bob!, ann!);
    expect(await n.items(ann!)).toMatchObject([{ type: 'follow', actorCount: 1 }]);
  });
});

describe('follow requests', () => {
  async function privateAccount() {
    const [ann, bob, cy] = await n.users(3);
    expect(
      (await as(ann!).patch('/v1/me/settings', { requireFollowApproval: true })).statusCode,
    ).toBe(200);
    return { ann: ann!, bob: bob!, cy: cy! };
  }

  it('ask the person, not announce a follow', async () => {
    const { ann, bob } = await privateAccount();
    await n.follow(bob, ann);
    const items = await n.items(ann);
    expect(items).toMatchObject([
      { type: 'follow_request', actorCount: 1, actors: [{ id: bob.id }] },
    ]);
  });

  it('are answered by approving: the request goes, the asker hears back, no follow notice', async () => {
    const { ann, bob } = await privateAccount();
    await n.follow(bob, ann);
    expect((await as(ann).post(`/v1/me/follow-requests/${bob.id}`)).statusCode).toBe(204);

    expect(await n.items(ann)).toEqual([]);
    expect(await n.items(bob)).toMatchObject([
      { type: 'follow_accepted', actors: [{ id: ann.id, username: ann.username }] },
    ]);
  });

  it('are answered by declining: the request goes and the asker is told nothing', async () => {
    const { ann, bob } = await privateAccount();
    await n.follow(bob, ann);
    expect((await as(ann).del(`/v1/me/follow-requests/${bob.id}`)).statusCode).toBe(204);
    expect(await n.items(ann)).toEqual([]);
    expect(await n.items(bob)).toEqual([]);
  });

  it('go when the asker withdraws', async () => {
    const { ann, bob } = await privateAccount();
    await n.follow(bob, ann);
    await as(bob).del(`/v1/users/${ann.username}/follow`);
    expect(await n.items(ann)).toEqual([]);
  });

  it('go when the asker is blocked', async () => {
    const { ann, bob } = await privateAccount();
    await n.follow(bob, ann);
    expect((await as(ann).post(`/v1/users/${bob.username}/block`)).statusCode).toBe(204);
    expect(await n.items(ann)).toEqual([]);
    await as(ann).del(`/v1/users/${bob.username}/block`);
    expect(await n.items(ann)).toEqual([]);
  });

  it('are all answered when the account stops asking for approval', async () => {
    const { ann, bob, cy } = await privateAccount();
    await n.follow(bob, ann);
    await n.follow(cy, ann);
    expect(only(await n.items(ann), 'follow_request')).toHaveLength(2);

    await as(ann).patch('/v1/me/settings', { requireFollowApproval: false });
    expect(await n.items(ann)).toEqual([]);
    for (const asker of [bob, cy]) {
      expect(await n.items(asker)).toMatchObject([
        { type: 'follow_accepted', actors: [{ id: ann.id }] },
      ]);
    }
  });

  it('tell the asker again when a second request is approved after an earlier one', async () => {
    const { ann, bob } = await privateAccount();
    await n.follow(bob, ann);
    await as(ann).post(`/v1/me/follow-requests/${bob.id}`);
    await n.readAll(bob);
    await as(bob).del(`/v1/users/${ann.username}/follow`);
    await n.follow(bob, ann);
    await as(ann).post(`/v1/me/follow-requests/${bob.id}`);

    const items = await n.items(bob);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'follow_accepted', read: false });
  });
});

describe('likes on reviews', () => {
  it('tell the author, group while unread, and are taken back by an unlike', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await n.pause();
    await n.likeReview(cy!, review.id);

    const items = await n.items(ann!);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: 'review_like',
      actorCount: 2,
      review: { id: review.id, author: { id: ann!.id }, media: { id: review.media.id } },
    });
    expect(items[0]!.actors.map((actor) => actor.id)).toEqual([cy!.id, bob!.id]);

    await as(bob!).del(`/v1/reviews/${review.id}/like`);
    expect(await n.items(ann!)).toMatchObject([{ actorCount: 1, actors: [{ id: cy!.id }] }]);
    await as(cy!).del(`/v1/reviews/${review.id}/like`);
    expect(await n.items(ann!)).toEqual([]);
  });

  it('count a repeated like once, and your own like not at all', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await n.likeReview(bob!, review.id);
    expect(await n.items(ann!)).toMatchObject([{ type: 'review_like', actorCount: 1 }]);

    expect((await as(ann!).post(`/v1/reviews/${review.id}/like`)).statusCode).toBe(400);
    expect(await n.items(bob!)).toEqual([]);
  });

  it('keep separate reviews separate', async () => {
    const [ann, bob] = await n.users(2);
    const first = await n.review(ann!);
    const second = await n.review(ann!);
    await n.likeReview(bob!, first.id);
    await n.likeReview(bob!, second.id);
    const items = only(await n.items(ann!), 'review_like');
    expect(items.map((item) => item.review.id).sort()).toEqual([first.id, second.id].sort());
  });

  it('go when the review is deleted', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    expect((await as(ann!).del(`/v1/reviews/${review.id}`)).statusCode).toBe(204);
    expect(await n.items(ann!)).toEqual([]);
    expect(
      await n.sql('SELECT 1 FROM notifications WHERE entity_id = $1', [review.id]),
    ).toHaveLength(0);
  });
});

describe('likes and saves on lists', () => {
  it('tell the owner, keeping likes and saves apart', async () => {
    const [ann, bob, cy] = await n.users(3);
    const list = await n.makeList(ann!);
    expect((await as(bob!).post(`/v1/lists/${list.id}/like`)).statusCode).toBe(200);
    expect((await as(cy!).post(`/v1/lists/${list.id}/like`)).statusCode).toBe(200);
    expect((await as(bob!).post(`/v1/lists/${list.id}/save`)).statusCode).toBe(200);

    const items = await n.items(ann!);
    expect(items.map((item) => [item.type, item.actorCount]).sort()).toEqual([
      ['list_like', 2],
      ['list_save', 1],
    ]);
    const [like] = only(items, 'list_like');
    expect(like!.list).toMatchObject({
      id: list.id,
      slug: list.slug,
      title: 'A list',
      owner: { id: ann!.id },
    });
  });

  it('are taken back by an unlike and an unsave', async () => {
    const [ann, bob] = await n.users(2);
    const list = await n.makeList(ann!);
    await as(bob!).post(`/v1/lists/${list.id}/like`);
    await as(bob!).post(`/v1/lists/${list.id}/save`);
    await as(bob!).del(`/v1/lists/${list.id}/like`);
    expect(n.types(await n.items(ann!))).toEqual(['list_save']);
    await as(bob!).del(`/v1/lists/${list.id}/save`);
    expect(await n.items(ann!)).toEqual([]);
  });

  it('go when the list is deleted', async () => {
    const [ann, bob] = await n.users(2);
    const list = await n.makeList(ann!);
    await as(bob!).post(`/v1/lists/${list.id}/like`);
    expect((await as(ann!).del(`/v1/lists/${list.id}`)).statusCode).toBe(204);
    expect(await n.items(ann!)).toEqual([]);
  });
});

describe('likes on comments and activities', () => {
  it('tell the author of a comment, grouped', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    const comment = await n.comment(bob!, { review: review.id }, 'Well said, me.');
    for (const liker of [ann!, cy!]) {
      expect((await as(liker).post(`/v1/comments/${comment.id}/like`)).statusCode).toBe(200);
    }
    const [card] = only(await n.items(bob!), 'comment_like');
    expect(card).toMatchObject({
      actorCount: 2,
      comment: { id: comment.id, excerpt: 'Well said, me.', on: { kind: 'review' } },
    });
    await as(cy!).del(`/v1/comments/${comment.id}/like`);
    expect(only(await n.items(bob!), 'comment_like')[0]).toMatchObject({ actorCount: 1 });
  });

  it('tell the person whose activity was liked, and say what it was', async () => {
    const [ann, bob] = await n.users(2);
    const act = activityFor(ctx);
    await act.follow(bob!, ann!);
    const film = await n.works.film();
    await act.log(ann!, { mediaId: film });
    const [logged] = (await act.feed(bob!)).items as Activity[];
    expect((await as(bob!).post(`/v1/activities/${logged!.id}/like`)).statusCode).toBe(200);

    const [card] = only(await n.items(ann!), 'activity_like');
    expect(card).toMatchObject({
      actors: [{ id: bob!.id }],
      activity: { id: logged!.id, verb: 'logged', media: { id: film } },
    });

    await as(bob!).del(`/v1/activities/${logged!.id}/like`);
    expect(only(await n.items(ann!), 'activity_like')).toEqual([]);
  });
});

describe('comments', () => {
  it('tell the owner of a review, with the start of the text', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    const comment = await n.comment(bob!, { review: review.id }, '  Agree\n\nwith   all of it.  ');

    expect(await n.items(ann!)).toMatchObject([
      {
        type: 'comment',
        actorCount: 1,
        actors: [{ id: bob!.id }],
        comment: {
          id: comment.id,
          excerpt: 'Agree with all of it.',
          on: { kind: 'review', review: { id: review.id } },
        },
      },
    ]);
  });

  it('cut a long text on a character boundary', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.comment(bob!, { review: review.id }, '🎬'.repeat(300));
    const [card] = only(await n.items(ann!), 'comment');
    expect(Array.from(card!.comment.excerpt!)).toHaveLength(141);
    expect(card!.comment.excerpt!.endsWith('…')).toBe(true);
  });

  it('tell the owner of a list', async () => {
    const [ann, bob] = await n.users(2);
    const list = await n.makeList(ann!);
    const comment = await n.comment(bob!, { list: list.id }, 'Add Heat.');
    expect(await n.items(ann!)).toMatchObject([
      {
        type: 'comment',
        comment: { id: comment.id, on: { kind: 'list', list: { id: list.id, slug: list.slug } } },
      },
    ]);
  });

  it('say nothing of your own comments', async () => {
    const [ann] = await n.users(1);
    const review = await n.review(ann!);
    await n.comment(ann!, { review: review.id }, 'Note to self.');
    expect(await n.items(ann!)).toEqual([]);
  });

  it('withhold the text of a thread under a spoiler review', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!, { containsSpoilers: true });
    await n.comment(bob!, { review: review.id }, 'He was dead the whole time!');
    const [card] = only(await n.items(ann!), 'comment');
    expect(card!.comment.excerpt).toBeNull();
    expect(JSON.stringify(await n.page(ann!))).not.toContain('dead the whole time');
  });

  it('go when the comment is deleted — by its author or by the owner of the thread', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    const mine = await n.comment(bob!, { review: review.id }, 'First');
    const other = await n.comment(cy!, { review: review.id }, 'Second');
    expect(only(await n.items(ann!), 'comment')).toHaveLength(2);

    expect((await as(bob!).del(`/v1/comments/${mine.id}`)).statusCode).toBe(204);
    expect(only(await n.items(ann!), 'comment').map((item) => item.comment.id)).toEqual([other.id]);
    expect((await as(ann!).del(`/v1/comments/${other.id}`)).statusCode).toBe(204);
    expect(await n.items(ann!)).toEqual([]);
  });
});

describe('replies', () => {
  it('tell the author of the comment replied to, and the owner of the thread about the comment', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    const top = await n.comment(bob!, { review: review.id }, 'Top');
    await n.readAll(ann!);
    await n.readAll(bob!);
    const reply = await n.comment(cy!, { review: review.id }, 'Reply', top.id);

    expect(await n.items(bob!)).toMatchObject([
      { type: 'reply', read: false, actors: [{ id: cy!.id }], comment: { id: reply.id } },
    ]);
    const owner = await n.items(ann!);
    expect(owner[0]).toMatchObject({ type: 'comment', read: false, comment: { id: reply.id } });
  });

  it('tell a person once when they are both the owner and the one replied to', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    const top = await n.comment(ann!, { review: review.id }, 'My own top comment');
    await n.comment(bob!, { review: review.id }, 'Replying to the author', top.id);
    expect(n.types(await n.items(ann!))).toEqual(['reply']);
  });

  it('say nothing when you reply to yourself on your own review', async () => {
    const [ann] = await n.users(1);
    const review = await n.review(ann!);
    const top = await n.comment(ann!, { review: review.id }, 'Top');
    await n.comment(ann!, { review: review.id }, 'And again', top.id);
    expect(await n.items(ann!)).toEqual([]);
  });

  it('work on list threads too', async () => {
    const [ann, bob, cy] = await n.users(3);
    const list = await n.makeList(ann!);
    const top = await n.comment(bob!, { list: list.id }, 'Question?');
    await n.comment(cy!, { list: list.id }, 'Answer.', top.id);
    expect(await n.items(bob!)).toMatchObject([
      { type: 'reply', comment: { on: { kind: 'list' } } },
    ]);
  });
});

describe('mentions', () => {
  it('tell a person named in a comment, once, with the start of the text', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    const comment = await n.comment(
      cy!,
      { review: review.id },
      `Look, @${bob!.username}! @${bob!.username.toUpperCase()} you would love this`,
    );
    const items = await n.items(bob!);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: 'mention',
      actors: [{ id: cy!.id }],
      in: { kind: 'comment', comment: { id: comment.id, on: { kind: 'review' } } },
    });
    // The owner heard of the comment, and was not named.
    expect(n.types(await n.items(ann!))).toEqual(['comment']);
  });

  it('are not sent to yourself, to unknown names, or for what only looks like a name', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    await n.comment(
      cy!,
      { review: review.id },
      `@${cy!.username} @nobodyhere_xyz mail${bob!.username}@example.com see example.com/@${bob!.username}`,
    );
    expect(await n.items(bob!)).toEqual([]);
    expect(await n.items(cy!)).toEqual([]);
  });

  it('give a person who is also the owner or the one replied to a single, richer, notification', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    const top = await n.comment(bob!, { review: review.id }, 'Top');
    await n.comment(cy!, { review: review.id }, `@${bob!.username} @${ann!.username} hi`, top.id);

    expect(n.types(await n.items(bob!))).toEqual(['reply']);
    // The owner heard of both comments (Bob's and Cy's), and Cy's naming them added nothing.
    expect(n.types(await n.items(ann!))).toEqual(['comment', 'comment']);
  });

  it('tell only the people an edit adds, and never twice', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    const comment = await n.comment(cy!, { review: review.id }, `first draft @${bob!.username}`);
    await n.readAll(bob!);

    const edit = (body: string) => as(cy!).patch(`/v1/comments/${comment.id}`, { body });
    expect((await edit(`second draft @${bob!.username}`)).statusCode).toBe(200);
    expect((await n.unread(bob!)).count).toBe(0);

    const dee = (await n.users(1))[0]!;
    expect((await edit(`@${bob!.username} and @${dee.username}`)).statusCode).toBe(200);
    expect((await n.unread(bob!)).count).toBe(0);
    expect(n.types(await n.items(dee))).toEqual(['mention']);
  });

  it('tell a person named in a review, and only the people an edit adds', async () => {
    const [ann, bob, cy] = await n.users(3);
    const film = await n.works.film();
    const review = await n.review(ann!, { mediaId: film, body: `Seen it with @${bob!.username}` });
    expect(await n.items(bob!)).toMatchObject([
      {
        type: 'mention',
        in: {
          kind: 'review',
          review: { id: review.id, author: { id: ann!.id }, media: { id: film } },
        },
      },
    ]);
    await n.readAll(bob!);

    const edit = await as(ann!).patch(`/v1/reviews/${review.id}`, {
      body: `Seen it with @${bob!.username} and @${cy!.username}`,
    });
    expect(edit.statusCode).toBe(200);
    expect((await n.unread(bob!)).count).toBe(0);
    expect(n.types(await n.items(cy!))).toEqual(['mention']);
  });

  it('go when what they were in is deleted', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!, { body: `cc @${bob!.username}` });
    expect(n.types(await n.items(bob!))).toEqual(['mention']);
    await as(ann!).del(`/v1/reviews/${review.id}`);
    expect(await n.items(bob!)).toEqual([]);
  });

  it('are limited to the first ten names', async () => {
    const [ann, ...named] = await n.users(13);
    const review = await n.review(ann!);
    const author = (await n.users(1))[0]!;
    await n.comment(
      author,
      { review: review.id },
      named.map((user) => `@${user.username}`).join(' '),
    );
    const counts = await Promise.all(named.map(async (user) => (await n.items(user)).length));
    expect(counts.filter((count) => count === 1)).toHaveLength(10);
    expect(counts.filter((count) => count === 0)).toHaveLength(2);
  });
});

describe('the page shape', () => {
  it('is an ordinary cursor page of cards', async () => {
    const [ann, bob] = await n.users(2);
    await n.follow(bob!, ann!);
    const page = (await as(ann!).get('/v1/notifications')).json<Page<Notification>>();
    expect(page).toEqual({ items: expect.any(Array), nextCursor: null });
    expect(page.items[0]).toEqual({
      id: expect.any(String),
      type: 'follow',
      actors: [expect.objectContaining({ id: bob!.id })],
      actorCount: 1,
      at: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      read: false,
    });
  });
});
