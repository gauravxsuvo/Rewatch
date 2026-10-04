import type { Activity, ActivityVerb, List, Page, Review } from '@rewatch/contracts';
import type { TestContext } from './app';
import type { SignedUpUser } from './auth';
import { clientFor } from './client';

/** Helpers for activity tests: acting as users and reading feeds. */
export function activityFor(ctx: () => TestContext) {
  const as = clientFor(ctx);

  const follow = async (follower: SignedUpUser, target: SignedUpUser) => {
    const res = await as(follower).post(`/v1/users/${target.username}/follow`);
    if (res.statusCode !== 200) throw new Error(`follow failed: ${res.statusCode} ${res.body}`);
  };

  const feed = async (viewer: SignedUpUser, query = '') => {
    const res = await as(viewer).get(`/v1/feed${query}`);
    if (res.statusCode !== 200) throw new Error(`feed failed: ${res.statusCode} ${res.body}`);
    return res.json<Page<Activity>>();
  };

  /** A person's activity as seen by `viewer` (null: anonymous); the raw response. */
  const profileActivity = (viewer: SignedUpUser | null, owner: SignedUpUser, query = '') =>
    as(viewer).get(`/v1/users/${owner.username}/activity${query}`);

  const profileItems = async (viewer: SignedUpUser | null, owner: SignedUpUser, query = '') => {
    const res = await profileActivity(viewer, owner, query);
    return res.statusCode === 200 ? res.json<Page<Activity>>().items : null;
  };

  const verbs = (items: Activity[]): ActivityVerb[] => items.map((item) => item.verb);

  /** Every page of a feed, following cursors (`size` per page). */
  const allPages = async (viewer: SignedUpUser, size: number, query = '') => {
    const pages: Activity[][] = [];
    let cursor: string | null = null;
    do {
      const res = await as(viewer).get(
        `/v1/feed?limit=${size}${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      const page: Page<Activity> = res.json<Page<Activity>>();
      pages.push(page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return pages;
  };

  const log = (user: SignedUpUser, body: Record<string, unknown>) =>
    as(user).post('/v1/me/diary', body);
  const rate = (user: SignedUpUser, mediaId: string, rating: number | null) =>
    as(user).put(`/v1/me/media/${mediaId}`, { rating });
  const review = async (user: SignedUpUser, body: Record<string, unknown>) => {
    const res = await as(user).post('/v1/reviews', body);
    if (res.statusCode !== 201) throw new Error(`review failed: ${res.statusCode} ${res.body}`);
    return res.json<Review>();
  };
  const makeList = async (user: SignedUpUser, body: Record<string, unknown> = {}) => {
    const res = await as(user).post('/v1/lists', { title: 'A list', ...body });
    if (res.statusCode !== 201) throw new Error(`list failed: ${res.statusCode} ${res.body}`);
    return res.json<List>();
  };
  const addToList = (user: SignedUpUser, listId: string, body: Record<string, unknown>) =>
    as(user).post(`/v1/lists/${listId}/items`, body);

  return {
    as,
    follow,
    feed,
    profileActivity,
    profileItems,
    verbs,
    allPages,
    log,
    rate,
    review,
    makeList,
    addToList,
  };
}
