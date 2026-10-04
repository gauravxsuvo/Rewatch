import type {
  Comment,
  List,
  Notification,
  NotificationType,
  Page,
  Review,
  UnreadCount,
} from '@rewatch/contracts';
import { expect } from 'vitest';
import type { TestContext } from './app';
import { signup, type SignedUpUser } from './auth';
import { clientFor, sqlFor } from './client';
import { worksFor } from './works';

/** Helpers for notification tests: acting as users and reading their notification centres. */
export function notificationsFor(ctx: () => TestContext) {
  const as = clientFor(ctx);
  const sql = sqlFor(ctx);
  const works = worksFor(ctx);

  const users = (count: number) =>
    Promise.all(Array.from({ length: count }, () => signup(ctx().app)));

  const page = async (user: SignedUpUser, query = '') => {
    const res = await as(user).get(`/v1/notifications${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Page<Notification>>();
  };
  const items = async (user: SignedUpUser, query = '') => (await page(user, query)).items;
  const types = (list: Notification[]): NotificationType[] => list.map((item) => item.type);

  const unread = async (user: SignedUpUser) => {
    const res = await as(user).get('/v1/notifications/unread-count');
    expect(res.statusCode, res.body).toBe(200);
    return res.json<UnreadCount>();
  };

  const markRead = (user: SignedUpUser, body: unknown) =>
    as(user).post('/v1/notifications/read', body);
  const readAll = async (user: SignedUpUser) => {
    const res = await markRead(user, { all: true });
    expect(res.statusCode, res.body).toBe(200);
    return res.json<UnreadCount>();
  };

  const ok = (status: number, res: { statusCode: number; body: string }) =>
    expect(res.statusCode, res.body).toBe(status);

  const follow = async (follower: SignedUpUser, target: SignedUpUser) =>
    ok(200, await as(follower).post(`/v1/users/${target.username}/follow`));

  const review = async (user: SignedUpUser, body: Record<string, unknown> = {}) => {
    const res = await as(user).post('/v1/reviews', {
      mediaId: await works.film(),
      body: 'A review.',
      ...body,
    });
    ok(201, res);
    return res.json<Review>();
  };
  const likeReview = async (user: SignedUpUser, id: string) =>
    ok(200, await as(user).post(`/v1/reviews/${id}/like`));

  const makeList = async (user: SignedUpUser, body: Record<string, unknown> = {}) => {
    const res = await as(user).post('/v1/lists', { title: 'A list', ...body });
    ok(201, res);
    return res.json<List>();
  };

  /** A comment on a review or a list (`on`), optionally a reply. */
  const comment = async (
    user: SignedUpUser,
    on: { review: string } | { list: string },
    body: string,
    parentId?: string,
  ) => {
    const url =
      'review' in on ? `/v1/reviews/${on.review}/comments` : `/v1/lists/${on.list}/comments`;
    const res = await as(user).post(url, { body, ...(parentId ? { parentId } : {}) });
    ok(201, res);
    return res.json<Comment>();
  };

  const setPreference = async (user: SignedUpUser, type: NotificationType, inApp: boolean) =>
    ok(200, await as(user).patch('/v1/me/notification-preferences', { items: [{ type, inApp }] }));

  /**
   * Gives `recipient` `count` unread notifications from `actor` without going
   * through the API (grouped follows with distinct keys), `spacing` apart, newest first.
   */
  const seed = async (
    recipient: SignedUpUser,
    actor: SignedUpUser,
    count: number,
    options: { prefix?: string; spacingSeconds?: number; read?: boolean } = {},
  ) => {
    const prefix = options.prefix ?? 'seed';
    await sql(
      `WITH n AS (
         INSERT INTO notifications (recipient_id, type, entity_type, entity_id, group_key, actor_count,
                                    created_at, bumped_at, read_at)
         SELECT $1::uuid, 'follow', 'user', $1::uuid, $3::text || '-' || g, 1,
                now() - g * make_interval(secs => $4::int), now() - g * make_interval(secs => $4::int),
                CASE WHEN $5::boolean THEN now() END
         FROM generate_series(1, $2::int) g
         RETURNING id)
       INSERT INTO notification_actors (notification_id, actor_id) SELECT id, $6::uuid FROM n`,
      [recipient.id, count, prefix, options.spacingSeconds ?? 1, options.read ?? false, actor.id],
    );
  };

  return {
    as,
    sql,
    works,
    users,
    page,
    items,
    types,
    unread,
    markRead,
    readAll,
    follow,
    review,
    likeReview,
    makeList,
    comment,
    setPreference,
    seed,
    pause: (ms = 8) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
