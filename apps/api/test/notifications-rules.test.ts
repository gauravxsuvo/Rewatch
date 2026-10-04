import {
  OPTIONAL_NOTIFICATION_TYPES,
  type Notification,
  type NotificationPreferences,
  type Page,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { notificationRepository } from '../src/modules/notifications/repository';
import { useTestApp } from './support/app';
import type { SignedUpUser } from './support/auth';
import { notificationsFor } from './support/notifications';

const ctx = useTestApp();
const n = notificationsFor(ctx);
const { as } = n;

const MISSING = '00000000-0000-7000-8000-000000000000';

describe('who is never told', () => {
  it('a person who muted the actor — and the notice appears nowhere afterwards either', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    expect((await as(ann!).post(`/v1/users/${bob!.username}/mute`)).statusCode).toBe(204);

    await n.likeReview(bob!, review.id);
    expect(await n.items(ann!)).toEqual([]);
    expect(await n.unread(ann!)).toEqual({ count: 0, capped: false });

    // Muting is not a block: unmuting does not conjure what was never sent.
    await as(ann!).del(`/v1/users/${bob!.username}/mute`);
    expect(await n.items(ann!)).toEqual([]);
  });

  it('a person who blocked the actor, or was blocked by them', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    await as(ann!).post(`/v1/users/${bob!.username}/block`);
    // Bob cannot even see the review, so the like fails and tells nobody.
    expect((await as(bob!).post(`/v1/reviews/${review.id}/like`)).statusCode).toBe(404);
    // Cy blocked by Ann: Cy cannot reach her either.
    await as(cy!).post(`/v1/users/${ann!.username}/block`);
    expect((await as(cy!).post(`/v1/reviews/${review.id}/like`)).statusCode).toBe(404);
    expect(await n.items(ann!)).toEqual([]);
  });

  it('an account that is gone (deactivated)', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    expect(await n.items(ann!)).toHaveLength(1);

    expect((await as(bob!).post('/v1/me/deactivate', { password: bob!.password })).statusCode).toBe(
      204,
    );
    expect(await n.items(ann!)).toEqual([]);
  });

  it('an account that is gone, as the recipient (a race the API paths do not reach)', async () => {
    const [ann, bob] = await n.users(2);
    await as(ann!).post('/v1/me/deactivate', { password: ann!.password });
    await notificationRepository.followed(ctx().database.db, bob!.id, ann!.id);
    expect(
      await n.sql(`SELECT 1 FROM notifications WHERE recipient_id = $1`, [ann!.id]),
    ).toHaveLength(0);
  });

  it('oneself', async () => {
    const [ann] = await n.users(1);
    await notificationRepository.followed(ctx().database.db, ann!.id, ann!.id);
    expect(
      await n.sql(`SELECT 1 FROM notifications WHERE recipient_id = $1`, [ann!.id]),
    ).toHaveLength(0);
  });
});

describe('what hides a notification afterwards', () => {
  it('a block hides it and unblocking brings it back', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await as(ann!).post(`/v1/users/${bob!.username}/block`);
    expect(await n.items(ann!)).toEqual([]);
    expect(await n.unread(ann!)).toEqual({ count: 0, capped: false });
    await as(ann!).del(`/v1/users/${bob!.username}/block`);
    expect(await n.items(ann!)).toHaveLength(1);
    expect(await n.unread(ann!)).toEqual({ count: 1, capped: false });
  });

  it('a mute hides it and unmuting brings it back', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await as(ann!).post(`/v1/users/${bob!.username}/mute`);
    expect(await n.items(ann!)).toEqual([]);
    await as(ann!).del(`/v1/users/${bob!.username}/mute`);
    expect(await n.items(ann!)).toHaveLength(1);
  });

  it('hides only the blocked person from a notification that names several', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await n.pause();
    await n.likeReview(cy!, review.id);
    await as(ann!).post(`/v1/users/${cy!.username}/block`);
    const [card] = await n.items(ann!);
    expect(card!.actors.map((actor) => actor.id)).toEqual([bob!.id]);
  });

  it('a list taken private hides the notices about comments of others, not the owner’s', async () => {
    const [ann, bob, cy] = await n.users(3);
    const list = await n.makeList(ann!);
    const top = await n.comment(bob!, { list: list.id }, 'Question?');
    await n.comment(cy!, { list: list.id }, 'Answer.', top.id);
    expect(n.types(await n.items(bob!))).toEqual(['reply']);

    expect(
      (await as(ann!).patch(`/v1/lists/${list.id}`, { visibility: 'private' })).statusCode,
    ).toBe(200);
    expect(await n.items(bob!)).toEqual([]);
    expect(n.types(await n.items(ann!))).toEqual(['comment', 'comment']);
  });

  it('a profile that is closed to the recipient hides what its owner wrote, until they may see it', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    await as(cy!).patch('/v1/me/settings', { profileVisibility: 'followers' });
    await n.comment(cy!, { review: review.id }, `Hello @${bob!.username}`);
    expect(await n.items(bob!)).toEqual([]);
    expect(await n.unread(bob!)).toEqual({ count: 0, capped: false });

    await n.follow(bob!, cy!);
    expect(n.types(await n.items(bob!))).toEqual(['mention']);
  });

  it('a mention in a review hides when the author’s profile closes', async () => {
    const [ann, bob] = await n.users(2);
    await n.review(ann!, { body: `for @${bob!.username}` });
    expect(await n.items(bob!)).toHaveLength(1);
    await as(ann!).patch('/v1/me/settings', { profileVisibility: 'private' });
    expect(await n.items(bob!)).toEqual([]);
  });

  it('a review taken down by moderation', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await n.sql(`UPDATE reviews SET moderation_state = 'hidden' WHERE id = $1`, [review.id]);
    expect(await n.items(ann!)).toEqual([]);
    expect(await n.unread(ann!)).toEqual({ count: 0, capped: false });
  });

  it('a work that was merged away', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    const target = await n.works.film();
    await n.sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [review.media.id, target]);
    expect(await n.items(ann!)).toEqual([]);
  });
});

describe('preferences', () => {
  it('start with every type that has a switch on, in the order of the types', async () => {
    const [ann] = await n.users(1);
    const res = await as(ann!).get('/v1/me/notification-preferences');
    expect(res.statusCode).toBe(200);
    expect(res.json<NotificationPreferences>().items).toEqual(
      OPTIONAL_NOTIFICATION_TYPES.map((type) => ({ type, inApp: true })),
    );
  });

  it('stop new notifications of a type, keep the ones already there, and start again when turned on', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);

    await n.setPreference(ann!, 'review_like', false);
    await n.likeReview(cy!, review.id);
    // Bob's like is still there, and Cy's was never recorded.
    expect(await n.items(ann!)).toMatchObject([{ type: 'review_like', actorCount: 1 }]);

    await n.setPreference(ann!, 'review_like', true);
    await as(cy!).del(`/v1/reviews/${review.id}/like`);
    await n.likeReview(cy!, review.id);
    expect(await n.items(ann!)).toMatchObject([{ type: 'review_like', actorCount: 2 }]);
  });

  it('are per type: turning off likes leaves follows alone', async () => {
    const [ann, bob] = await n.users(2);
    await n.setPreference(ann!, 'review_like', false);
    await n.follow(bob!, ann!);
    expect(n.types(await n.items(ann!))).toEqual(['follow']);
  });

  it('keep the types you leave out when you save some', async () => {
    const [ann] = await n.users(1);
    await n.setPreference(ann!, 'mention', false);
    await n.setPreference(ann!, 'follow', false);
    await n.setPreference(ann!, 'mention', true);
    const items = (await as(ann!).get('/v1/me/notification-preferences'))
      .json<NotificationPreferences>()
      .items.filter((item) => !item.inApp);
    expect(items).toEqual([{ type: 'follow', inApp: false }]);
  });

  it('apply to follow requests, comments, replies and mentions too', async () => {
    const [ann, bob, cy, pat] = await n.users(4);
    // A private account that does not want to hear of requests.
    await as(pat!).patch('/v1/me/settings', { requireFollowApproval: true });
    await n.setPreference(pat!, 'follow_request', false);
    await n.follow(bob!, pat!);
    expect(await n.items(pat!)).toEqual([]);

    // An author who does not want to hear of comments, replies or mentions.
    for (const type of ['comment', 'reply', 'mention'] as const) {
      await n.setPreference(ann!, type, false);
    }
    const review = await n.review(ann!);
    const top = await n.comment(ann!, { review: review.id }, 'Top');
    await n.comment(bob!, { review: review.id }, `hi @${ann!.username}`);
    await n.comment(cy!, { review: review.id }, 'a reply', top.id);
    expect(await n.items(ann!)).toEqual([]);
  });

  it('are validated', async () => {
    const [ann] = await n.users(1);
    const patch = (body: unknown) => as(ann!).patch('/v1/me/notification-preferences', body);
    expect((await patch({ items: [] })).statusCode).toBe(400);
    expect((await patch({ items: [{ type: 'nope', inApp: true }] })).statusCode).toBe(400);
    expect(
      (
        await patch({
          items: [
            { type: 'follow', inApp: true },
            { type: 'follow', inApp: false },
          ],
        })
      ).statusCode,
    ).toBe(400);
    expect((await patch({ items: [{ type: 'follow', inApp: 'yes' }] })).statusCode).toBe(400);
    expect((await patch({ items: [{ type: 'follow', inApp: true }], extra: 1 })).statusCode).toBe(
      400,
    );
  });
});

describe('reading', () => {
  it('marks some, all, and only up to what you have shown', async () => {
    const [ann, bob, cy] = await n.users(3);
    const first = await n.review(ann!);
    const second = await n.review(ann!);
    await n.likeReview(bob!, first.id);
    await n.likeReview(bob!, second.id);
    const [newest, older] = await n.items(ann!);
    expect(await n.unread(ann!)).toEqual({ count: 2, capped: false });

    const one = await n.markRead(ann!, { ids: [older!.id] });
    expect(one.json()).toEqual({ count: 1, capped: false });
    expect((await n.items(ann!)).map((item) => item.read)).toEqual([false, true]);

    // Something arrives after the page was shown; "mark all" up to what was shown leaves it.
    await n.pause();
    await n.follow(cy!, ann!);
    const shown = await n.markRead(ann!, { all: true, upTo: newest!.at });
    expect(shown.json()).toEqual({ count: 1, capped: false });
    expect(n.types(await n.items(ann!, '?unread=true'))).toEqual(['follow']);

    const all = await n.markRead(ann!, { all: true });
    expect(all.json()).toEqual({ count: 0, capped: false });
    expect(await n.items(ann!, '?unread=true')).toEqual([]);
  });

  it('is idempotent, and ignores ids that are not yours or do not exist', async () => {
    const [ann, bob, cy] = await n.users(3);
    await n.follow(cy!, bob!);
    await n.follow(cy!, ann!);
    const [mineCard] = await n.items(ann!);
    const [theirsCard] = await n.items(bob!);

    const res = await n.markRead(ann!, { ids: [theirsCard!.id, MISSING] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ count: 1, capped: false });
    expect((await n.items(bob!))[0]!.read).toBe(false);

    await n.markRead(ann!, { ids: [mineCard!.id] });
    const again = await n.markRead(ann!, { ids: [mineCard!.id] });
    expect(again.json()).toEqual({ count: 0, capped: false });
  });

  it('shows only the unread ones when asked', async () => {
    const [ann, bob, cy] = await n.users(3);
    await n.follow(bob!, ann!);
    await n.readAll(ann!);
    const review = await n.review(ann!);
    await n.likeReview(cy!, review.id);
    expect(await n.items(ann!)).toHaveLength(2);
    expect(n.types(await n.items(ann!, '?unread=true'))).toEqual(['review_like']);
  });

  it('counts up to 99 and then says there are more', async () => {
    const [ann, bob] = await n.users(2);
    await n.seed(ann!, bob!, 120, { prefix: 'cap' });
    expect(await n.unread(ann!)).toEqual({ count: 99, capped: true });
    await n.readAll(ann!);
    expect(await n.unread(ann!)).toEqual({ count: 0, capped: false });
  });

  it('counts exactly what the list would show', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await n.follow(cy!, ann!);
    expect((await n.unread(ann!)).count).toBe((await n.items(ann!, '?unread=true')).length);
    await as(ann!).post(`/v1/users/${cy!.username}/mute`);
    expect((await n.unread(ann!)).count).toBe((await n.items(ann!, '?unread=true')).length);
    expect((await n.unread(ann!)).count).toBe(1);
  });

  it('a read group is closed: the next like starts a new notification', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await n.readAll(ann!);
    await n.pause();
    await n.likeReview(cy!, review.id);
    const items = await n.items(ann!);
    expect(items.map((item) => [item.actorCount, item.read])).toEqual([
      [1, false],
      [1, true],
    ]);
  });
});

describe('paging', () => {
  it('walks every notification once, newest first, for any page size', async () => {
    const [ann, bob] = await n.users(2);
    await n.seed(ann!, bob!, 23, { prefix: 'page' });
    const all = await n.items(ann!, '?limit=100');
    expect(all).toHaveLength(23);
    for (const size of [1, 4, 10, 23, 50]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res: Page<Notification> = (
          await as(ann!).get(
            `/v1/notifications?limit=${size}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
          )
        ).json();
        expect(res.items.length).toBeLessThanOrEqual(size);
        seen.push(...res.items.map((item) => item.id));
        cursor = res.nextCursor;
      } while (cursor);
      expect(seen, `size ${size}`).toEqual(all.map((item) => item.id));
    }
  });

  it('puts a group that gained a person back on top', async () => {
    const [ann, bob, cy, di] = await n.users(4);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await n.pause();
    await n.follow(cy!, ann!);
    expect(n.types(await n.items(ann!))).toEqual(['follow', 'review_like']);
    await n.pause();
    await n.likeReview(di!, review.id);
    expect(n.types(await n.items(ann!))).toEqual(['review_like', 'follow']);
  });

  it('turns a tampered cursor away', async () => {
    const [ann] = await n.users(1);
    for (const cursor of [
      'x',
      'eyJhdCI6MX0',
      Buffer.from('{"at":"nope","id":"nope"}').toString('base64url'),
    ]) {
      const res = await as(ann!).get(`/v1/notifications?cursor=${cursor}`);
      expect(res.statusCode, cursor).toBe(400);
    }
    expect((await as(ann!).get('/v1/notifications?limit=0')).statusCode).toBe(400);
    expect((await as(ann!).get('/v1/notifications?limit=101')).statusCode).toBe(400);
  });
});

describe('access', () => {
  it('needs an account everywhere', async () => {
    for (const [method, url, body] of [
      ['get', '/v1/notifications'],
      ['get', '/v1/notifications/unread-count'],
      ['post', '/v1/notifications/read', { all: true }],
      ['get', '/v1/me/notification-preferences'],
      ['patch', '/v1/me/notification-preferences', { items: [{ type: 'follow', inApp: true }] }],
    ] as const) {
      const client = as(null);
      const res =
        method === 'get'
          ? await client.get(url)
          : method === 'post'
            ? await client.post(url, body)
            : await client.patch(url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('validates what is marked read', async () => {
    const [ann] = await n.users(1);
    for (const body of [
      {},
      { ids: [] },
      { ids: ['nope'] },
      { ids: Array.from({ length: 101 }, () => MISSING) },
      { all: false },
      { all: true, upTo: 'yesterday' },
      { all: true, ids: [MISSING] },
    ]) {
      expect((await n.markRead(ann!, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it('lets a suspended person read and mark read', async () => {
    const [ann, bob] = await n.users(2);
    await n.follow(bob!, ann!);
    await n.sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [ann!.id],
    );
    expect(await n.items(ann!)).toHaveLength(1);
    expect((await n.readAll(ann!)).count).toBe(0);
  });
});

describe('upkeep', () => {
  const maintain = async () => {
    await ctx().jobs.send('conversation.maintain', {});
    await ctx().jobs.drain();
  };
  const count = async (where: string, params: unknown[] = []) =>
    (
      await n.sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM notifications WHERE ${where}`,
        params,
      )
    )[0]!.n;

  it('forgets read notifications after 90 days and everything after a year', async () => {
    const [ann, bob] = await n.users(2);
    await n.seed(ann!, bob!, 3, { prefix: 'keep', read: true });
    await n.sql(
      `UPDATE notifications SET read_at = now() - interval '91 days'
       WHERE recipient_id = $1 AND group_key = 'keep-1'`,
      [ann!.id],
    );
    await n.sql(
      `UPDATE notifications SET created_at = now() - interval '400 days', bumped_at = now() - interval '400 days'
       WHERE recipient_id = $1 AND group_key = 'keep-2'`,
      [ann!.id],
    );
    await maintain();
    expect(await count('recipient_id = $1', [ann!.id])).toBe(1);
  });

  it('removes notifications whose subject is gone, and ones nobody is behind', async () => {
    const [ann, bob] = await n.users(2);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    const list = await n.makeList(ann!);
    await as(bob!).post(`/v1/lists/${list.id}/like`);
    await n.follow(bob!, ann!);
    expect(await count('recipient_id = $1', [ann!.id])).toBe(3);

    // Rows vanish behind the application's back (a hard delete, a lost actor row).
    await n.sql(`DELETE FROM reviews WHERE id = $1`, [review.id]);
    await n.sql(
      `DELETE FROM notification_actors WHERE notification_id IN
         (SELECT id FROM notifications WHERE recipient_id = $1 AND type = 'follow')`,
      [ann!.id],
    );
    await maintain();
    expect(
      (
        await n.sql<{ type: string }>(`SELECT type FROM notifications WHERE recipient_id = $1`, [
          ann!.id,
        ])
      ).map((row) => row.type),
    ).toEqual(['list_like']);
  });

  it('repairs a drifted count of people', async () => {
    const [ann, bob, cy] = await n.users(3);
    await n.follow(bob!, ann!);
    await n.follow(cy!, ann!);
    await n.sql(`UPDATE notifications SET actor_count = 9 WHERE recipient_id = $1`, [ann!.id]);
    expect((await n.items(ann!))[0]!.actorCount).toBe(9);
    await maintain();
    expect((await n.items(ann!))[0]!.actorCount).toBe(2);
  });
});

describe('erasing an account', () => {
  async function erase(user: SignedUpUser) {
    await as(user).post('/v1/me/delete', { password: user.password });
    await n.sql(
      `UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`,
      [user.id],
    );
    await ctx().jobs.send('account.purge', {});
    await ctx().jobs.drain();
  }

  it('takes the person out of other people’s notifications and drops the ones left with nobody', async () => {
    const [ann, bob, cy, di] = await n.users(4);
    const review = await n.review(ann!);
    await n.likeReview(bob!, review.id);
    await n.likeReview(cy!, review.id);
    await n.follow(bob!, ann!);
    await n.follow(di!, ann!);

    await erase(bob!);
    const items = await n.items(ann!);
    const like = items.find((item) => item.type === 'review_like')!;
    const follow = items.find((item) => item.type === 'follow')!;
    expect(like).toMatchObject({ actorCount: 1, actors: [{ id: cy!.id }] });
    expect(follow).toMatchObject({ actorCount: 1, actors: [{ id: di!.id }] });
    expect(
      await n.sql(`SELECT 1 FROM notification_actors WHERE actor_id = $1`, [bob!.id]),
    ).toHaveLength(0);

    await erase(cy!);
    expect(n.types(await n.items(ann!))).toEqual(['follow']);
  });

  it('removes the person’s own notifications and preferences', async () => {
    const [ann, bob] = await n.users(2);
    await n.follow(bob!, ann!);
    await n.setPreference(ann!, 'follow', false);
    await erase(ann!);
    expect(
      await n.sql(`SELECT 1 FROM notifications WHERE recipient_id = $1`, [ann!.id]),
    ).toHaveLength(0);
    expect(
      await n.sql(`SELECT 1 FROM notification_preferences WHERE user_id = $1`, [ann!.id]),
    ).toHaveLength(0);
  });
});

describe('the database', () => {
  const insert = (recipient: string, columns: string, values: string) =>
    n.sql(`INSERT INTO notifications (recipient_id, ${columns}) VALUES ($1, ${values})`, [
      recipient,
    ]);

  it('refuses a type that does not point at what it is about, and rows with both or neither key', async () => {
    const [ann] = await n.users(1);
    await expect(
      insert(
        ann!.id,
        'type, entity_type, entity_id, group_key',
        `'review_like', 'list', gen_random_uuid(), 'k'`,
      ),
    ).rejects.toThrow(/notifications_type_entity_check/);
    await expect(
      insert(ann!.id, 'type, entity_type, entity_id', `'follow', 'user', gen_random_uuid()`),
    ).rejects.toThrow(/notifications_key_check/);
    await expect(
      insert(
        ann!.id,
        'type, entity_type, entity_id, group_key, dedupe_key',
        `'follow', 'user', gen_random_uuid(), 'a', 'b'`,
      ),
    ).rejects.toThrow(/notifications_key_check/);
    await expect(
      insert(
        ann!.id,
        'type, entity_type, entity_id, group_key',
        `'poke', 'user', gen_random_uuid(), 'k'`,
      ),
    ).rejects.toThrow(/notifications_type_check/);
  });

  it('allows one open group per key, and a new one once it is read', async () => {
    const [ann] = await n.users(1);
    const cols = 'type, entity_type, entity_id, group_key';
    const vals = `'follow', 'user', gen_random_uuid(), 'dup'`;
    await insert(ann!.id, cols, vals);
    await expect(insert(ann!.id, cols, vals)).rejects.toThrow(/notifications_group_uniq/);
    await n.sql(`UPDATE notifications SET read_at = now() WHERE recipient_id = $1`, [ann!.id]);
    await insert(ann!.id, cols, vals);
  });
});
