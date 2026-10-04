import type { Page, Review } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

type Who = 'anonymous' | 'stranger' | 'follower' | 'self';

/** An author with a review, a stranger, and a follower; the author's settings are applied. */
async function setup(settings: Record<string, unknown> = {}) {
  const [author, stranger, follower] = await Promise.all(
    Array.from({ length: 3 }, () => signup(ctx().app)),
  );
  const film = await works.film();
  const res = await as(author!).post('/v1/reviews', { mediaId: film, body: 'Visible?' });
  const review = res.json<Review>();
  // Follow first (a private account would hold the request), then change the settings.
  await as(follower!).post(`/v1/users/${author!.username}/follow`);
  await as(author!).patch('/v1/me/settings', settings);
  const viewers: Record<Who, SignedUpUser | null> = {
    anonymous: null,
    stranger: stranger!,
    follower: follower!,
    self: author!,
  };
  return { author: author!, film, review, viewers };
}

/** Everything a viewer can use to find the review. */
async function sees(
  fixture: Awaited<ReturnType<typeof setup>>,
  who: Who,
): Promise<{ direct: boolean; inMediaList: boolean; inProfileList: boolean }> {
  const viewer = fixture.viewers[who];
  const direct = (await as(viewer).get(`/v1/reviews/${fixture.review.id}`)).statusCode === 200;
  const list = await as(viewer).get(`/v1/media/${fixture.film}/reviews`);
  const inMediaList =
    list.statusCode === 200 &&
    list.json<Page<Review>>().items.some((item) => item.id === fixture.review.id);
  const profile = await as(viewer).get(`/v1/users/${fixture.author.username}/reviews`);
  const inProfileList =
    profile.statusCode === 200 &&
    profile.json<Page<Review>>().items.some((item) => item.id === fixture.review.id);
  return { direct, inMediaList, inProfileList };
}

const ALL = { direct: true, inMediaList: true, inProfileList: true };
const NONE = { direct: false, inMediaList: false, inProfileList: false };

describe('who can see a review (the profile rules apply to what people write)', () => {
  const cases: Array<{
    name: string;
    settings: Record<string, unknown>;
    expected: Record<Who, typeof ALL>;
  }> = [
    {
      name: 'a public profile',
      settings: {},
      expected: { anonymous: ALL, stranger: ALL, follower: ALL, self: ALL },
    },
    {
      name: 'a private account (follow approval)',
      settings: { requireFollowApproval: true },
      expected: { anonymous: NONE, stranger: NONE, follower: ALL, self: ALL },
    },
    {
      name: 'a profile limited to followers',
      settings: { profileVisibility: 'followers' },
      expected: { anonymous: NONE, stranger: NONE, follower: ALL, self: ALL },
    },
    {
      name: 'a private profile',
      settings: { profileVisibility: 'private' },
      expected: { anonymous: NONE, stranger: NONE, follower: NONE, self: ALL },
    },
  ];

  for (const { name, settings, expected } of cases) {
    it(`handles ${name}`, async () => {
      const fixture = await setup(settings);
      for (const who of ['anonymous', 'stranger', 'follower', 'self'] as const) {
        expect(await sees(fixture, who), who).toEqual(expected[who]);
      }
    });
  }

  it('hides the reviews of deactivated and banned accounts, keeps suspended ones', async () => {
    const fixture = await setup();
    expect(await sees(fixture, 'stranger')).toEqual(ALL);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '7 days' WHERE id = $1`,
      [fixture.author.id],
    );
    expect(await sees(fixture, 'stranger')).toEqual(ALL);
    for (const status of ['deactivated', 'banned']) {
      await sql(`UPDATE users SET status = $2, suspended_until = NULL WHERE id = $1`, [
        fixture.author.id,
        status,
      ]);
      expect(await sees(fixture, 'stranger'), status).toEqual(NONE);
      expect(await sees(fixture, 'follower'), status).toEqual(NONE);
    }
  });

  it('hides a moderated review from everyone but its author, who reads it on their own pages with a notice', async () => {
    const fixture = await setup();
    await sql(`UPDATE reviews SET moderation_state = 'hidden' WHERE id = $1`, [fixture.review.id]);
    expect(await sees(fixture, 'stranger')).toEqual(NONE);
    expect(await sees(fixture, 'follower')).toEqual(NONE);
    expect(await sees(fixture, 'anonymous')).toEqual(NONE);
    // The author: their review and their profile page, never the work's public list.
    expect(await sees(fixture, 'self')).toEqual({
      direct: true,
      inMediaList: false,
      inProfileList: true,
    });
  });

  it('hides reviews of a work that has been hidden from the catalog', async () => {
    const fixture = await setup();
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [fixture.film]);
    expect(await sees(fixture, 'stranger')).toEqual(NONE);
  });
});

describe('blocking', () => {
  it('hides reviews from the blocked and from the blocker, and ends likes and comments', async () => {
    const [author, blocked, bystander] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    const film = await works.film();
    const written = (
      await as(author!).post('/v1/reviews', { mediaId: film, body: 'About to block.' })
    ).json<Review>();
    const theirs = (
      await as(blocked!).post('/v1/reviews', { mediaId: film, body: 'From the blocked one.' })
    ).json<Review>();
    expect((await as(blocked!).post(`/v1/reviews/${written.id}/like`)).statusCode).toBe(200);

    expect((await as(author!).post(`/v1/users/${blocked!.username}/block`)).statusCode).toBe(204);

    // The blocked cannot find, like or comment on the review...
    expect((await as(blocked!).get(`/v1/reviews/${written.id}`)).statusCode).toBe(404);
    expect((await as(blocked!).post(`/v1/reviews/${written.id}/like`)).statusCode).toBe(404);
    expect(
      (await as(blocked!).post(`/v1/reviews/${written.id}/comments`, { body: 'hi' })).statusCode,
    ).toBe(404);
    expect((await as(blocked!).get(`/v1/reviews/${written.id}/comments`)).statusCode).toBe(404);
    expect((await as(blocked!).get(`/v1/users/${author!.username}/reviews`)).statusCode).toBe(404);
    // ...and the blocker no longer sees theirs.
    expect((await as(author!).get(`/v1/reviews/${theirs.id}`)).statusCode).toBe(404);
    const list = (await as(author!).get(`/v1/media/${film}/reviews?sort=recent`)).json<
      Page<Review>
    >();
    expect(list.items.map((item) => item.id)).toEqual([written.id]);
    const blockedList = (await as(blocked!).get(`/v1/media/${film}/reviews?sort=recent`)).json<
      Page<Review>
    >();
    expect(blockedList.items.map((item) => item.id)).toEqual([theirs.id]);
    // A bystander sees both.
    const both = (await as(bystander!).get(`/v1/media/${film}/reviews?sort=recent`)).json<
      Page<Review>
    >();
    expect(both.items).toHaveLength(2);

    // Blocking the other way round hides them too.
    expect((await as(author!).del(`/v1/users/${blocked!.username}/block`)).statusCode).toBe(204);
    expect((await as(blocked!).post(`/v1/users/${author!.username}/block`)).statusCode).toBe(204);
    expect((await as(blocked!).get(`/v1/reviews/${written.id}`)).statusCode).toBe(404);
    expect((await as(author!).get(`/v1/reviews/${theirs.id}`)).statusCode).toBe(404);
    // Unblocked, everything is back.
    await as(blocked!).del(`/v1/users/${author!.username}/block`);
    expect((await as(blocked!).get(`/v1/reviews/${written.id}`)).statusCode).toBe(200);
  });

  it('lets a blocked reader take back a like they gave earlier', async () => {
    const [author, fan] = [await signup(ctx().app), await signup(ctx().app)];
    const written = (
      await as(author).post('/v1/reviews', { mediaId: await works.film(), body: 'Hello' })
    ).json<Review>();
    await as(fan).post(`/v1/reviews/${written.id}/like`);
    await as(author).post(`/v1/users/${fan.username}/block`);
    const undone = await as(fan).del(`/v1/reviews/${written.id}/like`);
    expect(undone.statusCode).toBe(200);
    expect(undone.json()).toEqual({ liked: false, likeCount: 0 });
  });
});

describe('the rating and viewing date follow the author’s other privacy settings', () => {
  it('shows the rating and date only to those who may see ratings and the diary', async () => {
    const [author, stranger] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    await as(author).put(`/v1/me/media/${film}`, { rating: 90 });
    await as(author).post('/v1/me/diary', { mediaId: film, consumedOn: '2025-02-02' });
    const written = (
      await as(author).post('/v1/reviews', { mediaId: film, body: 'Rated.' })
    ).json<Review>();
    const seen = async (viewer: SignedUpUser | null) => {
      const review = (await as(viewer).get(`/v1/reviews/${written.id}`)).json<Review>();
      return { rating: review.rating, watchedOn: review.watchedOn };
    };
    expect(await seen(stranger)).toEqual({ rating: 90, watchedOn: '2025-02-02' });
    await as(author).patch('/v1/me/settings', { ratingsVisibility: 'private' });
    expect(await seen(stranger)).toEqual({ rating: null, watchedOn: '2025-02-02' });
    expect(await seen(author)).toEqual({ rating: 90, watchedOn: '2025-02-02' });
    await as(author).patch('/v1/me/settings', { diaryVisibility: 'followers' });
    expect(await seen(stranger)).toEqual({ rating: null, watchedOn: null });
    expect(await seen(null)).toEqual({ rating: null, watchedOn: null });
    expect(await seen(author)).toEqual({ rating: 90, watchedOn: '2025-02-02' });
    // Lists apply the same rules.
    const list = (await as(stranger).get(`/v1/media/${film}/reviews`)).json<Page<Review>>();
    expect(list.items[0]).toMatchObject({ rating: null, watchedOn: null });
  });
});
