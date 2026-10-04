import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { notificationsFor } from './support/notifications';

/**
 * Notifications are written inside the transactions of the events they report,
 * often onto the same open group: parallel likes and follows must neither lose
 * a person nor count one twice, and nothing may deadlock.
 */
const ctx = useTestApp();
const n = notificationsFor(ctx);
const { as } = n;

/** Every notification's counter equals the people recorded behind it. */
async function expectCountersExact() {
  const drift = await n.sql(
    `SELECT n.id FROM notifications n
     WHERE n.actor_count <> (SELECT count(*) FROM notification_actors na WHERE na.notification_id = n.id)`,
  );
  expect(drift).toEqual([]);
}

describe('parallel events', () => {
  it('twelve likes at once make one group with twelve people', async () => {
    const [ann, ...fans] = await n.users(13);
    const review = await n.review(ann!);
    const results = await Promise.all(
      fans.map((fan) => as(fan).post(`/v1/reviews/${review.id}/like`)),
    );
    expect(results.map((res) => res.statusCode)).toEqual(fans.map(() => 200));

    const items = await n.items(ann!);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'review_like', actorCount: 12 });
    expect(
      await n.sql(
        `SELECT 1 FROM notification_actors na JOIN notifications x ON x.id = na.notification_id
         WHERE x.recipient_id = $1`,
        [ann!.id],
      ),
    ).toHaveLength(12);
    await expectCountersExact();
  });

  it('twelve follows at once make one group with twelve people', async () => {
    const [ann, ...fans] = await n.users(13);
    const results = await Promise.all(
      fans.map((fan) => as(fan).post(`/v1/users/${ann!.username}/follow`)),
    );
    expect(results.map((res) => res.statusCode)).toEqual(fans.map(() => 200));
    expect(await n.items(ann!)).toMatchObject([{ type: 'follow', actorCount: 12 }]);
    await expectCountersExact();
  });

  it('likes and unlikes racing leave exactly the people who still like', async () => {
    const [ann, ...fans] = await n.users(9);
    const review = await n.review(ann!);
    await Promise.all(fans.map((fan) => n.likeReview(fan, review.id)));
    const leaving = fans.slice(0, 4);
    const staying = fans.slice(4);
    const joining = await n.users(4);

    await Promise.all([
      ...leaving.map((fan) => as(fan).del(`/v1/reviews/${review.id}/like`)),
      ...joining.map((fan) => as(fan).post(`/v1/reviews/${review.id}/like`)),
    ]);

    const items = await n.items(ann!);
    expect(items).toHaveLength(1);
    expect(items[0]!.actorCount).toBe(staying.length + joining.length);
    const behind = await n.sql<{ actor_id: string }>(
      `SELECT na.actor_id FROM notification_actors na JOIN notifications x ON x.id = na.notification_id
       WHERE x.recipient_id = $1`,
      [ann!.id],
    );
    expect(new Set(behind.map((row) => row.actor_id))).toEqual(
      new Set([...staying, ...joining].map((fan) => fan.id)),
    );
    await expectCountersExact();
  });

  it('every like is recorded once while the recipient keeps marking everything read', async () => {
    const [ann, ...fans] = await n.users(11);
    const review = await n.review(ann!);
    const readers = Array.from({ length: 6 }, () => n.readAll(ann!));
    await Promise.all([...fans.map((fan) => n.likeReview(fan, review.id)), ...readers]);

    const rows = await n.sql<{ actors: number }>(
      `SELECT count(*)::int AS actors FROM notification_actors na
       JOIN notifications x ON x.id = na.notification_id WHERE x.recipient_id = $1`,
      [ann!.id],
    );
    // However the groups were cut by the reads, ten people liked and ten are recorded.
    expect(rows[0]!.actors).toBe(10);
    const items = await n.items(ann!, '?limit=100');
    expect(items.reduce((sum, item) => sum + item.actorCount, 0)).toBe(10);
    await expectCountersExact();
  });

  it('a comment that mentions the owner and replies to them is told once', async () => {
    const [ann, bob, cy] = await n.users(3);
    const review = await n.review(ann!);
    const top = await n.comment(ann!, { review: review.id }, 'Top');
    await Promise.all([
      n.comment(bob!, { review: review.id }, `@${ann!.username} one`, top.id),
      n.comment(cy!, { review: review.id }, `@${ann!.username} two`, top.id),
    ]);
    expect(n.types(await n.items(ann!))).toEqual(['reply', 'reply']);
  });
});
