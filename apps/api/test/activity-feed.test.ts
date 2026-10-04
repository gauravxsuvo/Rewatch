import type { Activity, ActivityVerb, LikeResult } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { JobName } from '../src/jobs/types';
import { createJobHandlers } from '../src/services';
import { useTestApp } from './support/app';
import { activityFor } from './support/activity';
import { signup, type SignedUpUser } from './support/auth';
import { sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const sql = sqlFor(ctx);
const works = worksFor(ctx);
const act = activityFor(ctx);
const { as } = act;

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

type Who = 'anonymous' | 'stranger' | 'follower' | 'self';
const WHO: Who[] = ['anonymous', 'stranger', 'follower', 'self'];

const ALL: ActivityVerb[] = [
  'added_to_list',
  'created_list',
  'favourited',
  'followed',
  'logged',
  'rated',
  'reviewed',
];

/** An author who has done one of everything, a follower, a stranger; the author's settings applied last. */
async function setup(settings: Record<string, unknown> = {}) {
  const [author, follower, stranger, target] = await Promise.all(
    Array.from({ length: 4 }, () => signup(ctx().app)),
  );
  await act.follow(follower!, author!);
  const [rated, logged, reviewed, added] = [
    await works.film(),
    await works.film(),
    await works.film(),
    await works.film(),
  ];
  await act.rate(author!, rated, 80);
  await act.log(author!, { mediaId: logged, rating: 70 });
  await act.review(author!, { mediaId: reviewed, body: 'A review.' });
  const list = await act.makeList(author!);
  await act.addToList(author!, list.id, { mediaId: added });
  await as(author!).put('/v1/me/favourites/film', { items: [{ mediaId: rated }] });
  await act.follow(author!, target!);
  expect((await as(author!).patch('/v1/me/settings', settings)).statusCode).toBe(200);
  const viewers: Record<Who, SignedUpUser | null> = {
    anonymous: null,
    stranger: stranger!,
    follower: follower!,
    self: author!,
  };
  return { author: author!, follower: follower!, stranger: stranger!, target: target!, viewers };
}

/** The verbs a viewer sees on the author's activity page, or null if the page is not there for them. */
async function seen(fixture: Awaited<ReturnType<typeof setup>>, who: Who) {
  const items = await act.profileItems(fixture.viewers[who], fixture.author);
  return items ? act.verbs(items).sort() : null;
}

const without = (...verbs: ActivityVerb[]) => ALL.filter((verb) => !verbs.includes(verb));

describe('who sees what', () => {
  const cases: Array<{
    name: string;
    settings: Record<string, unknown>;
    expected: Record<Who, ActivityVerb[] | null>;
  }> = [
    {
      name: 'a public account',
      settings: {},
      expected: { anonymous: ALL, stranger: ALL, follower: ALL, self: ALL },
    },
    {
      name: 'activity for followers',
      settings: { activityVisibility: 'followers' },
      expected: { anonymous: null, stranger: null, follower: ALL, self: ALL },
    },
    {
      name: 'activity private',
      settings: { activityVisibility: 'private' },
      expected: { anonymous: null, stranger: null, follower: null, self: ALL },
    },
    {
      name: 'a profile for followers',
      settings: { profileVisibility: 'followers' },
      expected: { anonymous: null, stranger: null, follower: ALL, self: ALL },
    },
    {
      name: 'a private profile',
      settings: { profileVisibility: 'private' },
      expected: { anonymous: null, stranger: null, follower: null, self: ALL },
    },
    {
      name: 'a private account (follow approval)',
      settings: { requireFollowApproval: true },
      expected: { anonymous: null, stranger: null, follower: ALL, self: ALL },
    },
    {
      name: 'a private diary',
      settings: { diaryVisibility: 'private' },
      expected: {
        anonymous: without('logged'),
        stranger: without('logged'),
        follower: without('logged'),
        self: ALL,
      },
    },
    {
      name: 'private ratings',
      settings: { ratingsVisibility: 'private' },
      expected: {
        anonymous: without('rated'),
        stranger: without('rated'),
        follower: without('rated'),
        self: ALL,
      },
    },
    {
      name: 'favourites for followers',
      settings: { favouritesVisibility: 'followers' },
      expected: {
        anonymous: without('favourited'),
        stranger: without('favourited'),
        follower: ALL,
        self: ALL,
      },
    },
    {
      name: 'private favourites',
      settings: { favouritesVisibility: 'private' },
      expected: {
        anonymous: without('favourited'),
        stranger: without('favourited'),
        follower: without('favourited'),
        self: ALL,
      },
    },
  ];

  for (const { name, settings, expected } of cases) {
    it(`on ${name}`, async () => {
      const fixture = await setup(settings);
      for (const who of WHO) {
        expect(await seen(fixture, who), `${who} on ${name}`).toEqual(expected[who]);
      }
      // The follower's feed agrees with the page, whenever the page is there.
      const feed = act.verbs((await act.feed(fixture.follower)).items).sort();
      expect(feed, `feed on ${name}`).toEqual(expected.follower ?? []);
    });
  }
});

describe('what hides an activity after it was announced', () => {
  it('a list made private, a review or list taken down by moderation', async () => {
    const { author, follower } = await setup();
    const list = (await act.profileItems(author, author))!.find(
      (item) => item.verb === 'created_list',
    )!;
    const listId = (list as Extract<Activity, { verb: 'created_list' }>).list.id;
    await as(author).patch(`/v1/lists/${listId}`, { visibility: 'private' });
    expect(act.verbs((await act.feed(follower)).items)).not.toContain('created_list');
    expect(act.verbs((await act.feed(follower)).items)).not.toContain('added_to_list');
    await as(author).patch(`/v1/lists/${listId}`, { visibility: 'unlisted' });
    expect(act.verbs((await act.feed(follower)).items)).not.toContain('created_list');
    await as(author).patch(`/v1/lists/${listId}`, { visibility: 'public' });
    expect(act.verbs((await act.feed(follower)).items)).toContain('created_list');

    await sql(`UPDATE lists SET moderation_state = 'hidden' WHERE id = $1`, [listId]);
    expect(act.verbs((await act.feed(follower)).items)).not.toContain('created_list');
    await sql(`UPDATE reviews SET moderation_state = 'removed' WHERE user_id = $1`, [author.id]);
    expect(act.verbs((await act.feed(follower)).items)).not.toContain('reviewed');
  });

  it('an actor who is deactivated or banned (but not one who is suspended)', async () => {
    const { author, follower } = await setup();
    expect((await act.feed(follower)).items).toHaveLength(ALL.length);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [author.id],
    );
    expect((await act.feed(follower)).items).toHaveLength(ALL.length);
    await sql(`UPDATE users SET status = 'banned', suspended_until = NULL WHERE id = $1`, [
      author.id,
    ]);
    expect((await act.feed(follower)).items).toHaveLength(0);
    expect((await act.profileActivity(follower, author)).statusCode).toBe(404);
    await sql(`UPDATE users SET status = 'deactivated' WHERE id = $1`, [author.id]);
    expect((await act.feed(follower)).items).toHaveLength(0);
  });

  it('settings changed since: the same author, tightened, drops out of an existing feed', async () => {
    const { author, follower } = await setup();
    expect((await act.feed(follower)).items).toHaveLength(ALL.length);
    await as(author).patch('/v1/me/settings', { activityVisibility: 'private' });
    expect((await act.feed(follower)).items).toHaveLength(0);
    await as(author).patch('/v1/me/settings', { activityVisibility: 'followers' });
    expect((await act.feed(follower)).items).toHaveLength(ALL.length);
  });

  it('being unfollowed, while the page itself stays open', async () => {
    const { author, follower } = await setup();
    await as(follower).del(`/v1/users/${author.username}/follow`);
    expect((await act.feed(follower)).items).toHaveLength(0);
    expect((await act.profileItems(follower, author))!).toHaveLength(ALL.length);
  });
});

describe('paging', () => {
  /** Several authors, each with `each` ratings, a reader following all of them. */
  async function crowd(authors: number, each: number) {
    const reader = await signup(ctx().app);
    const people = await Promise.all(Array.from({ length: authors }, () => signup(ctx().app)));
    for (const person of people) await act.follow(reader, person);
    const films = await Promise.all(Array.from({ length: each }, () => works.film()));
    for (let round = 0; round < each; round += 1) {
      for (const person of people) await act.rate(person, films[round]!, 60);
    }
    return { reader, people, films };
  }

  it('walks every activity once, newest first, whatever the page size', async () => {
    const { reader } = await crowd(5, 9);
    for (const size of [1, 4, 7, 45, 100]) {
      const pages = await act.allPages(reader, size);
      const flat = pages.flat();
      expect(flat, `size ${size}`).toHaveLength(45);
      expect(new Set(flat.map((item) => item.id)).size).toBe(45);
      const keys = flat.map((item) => `${item.at}|${item.id}`);
      expect(keys).toEqual([...keys].sort().reverse());
      // The last page may be short; every other page is full.
      pages.slice(0, -1).forEach((page) => expect(page).toHaveLength(size));
    }
  });

  it('serves no duplicate and no gap while activity arrives, moves up and goes', async () => {
    const { reader, people, films } = await crowd(4, 10);
    const first = await as(reader).get('/v1/feed?limit=10');
    const page1 = first.json<{ items: Activity[]; nextCursor: string }>();
    const everything = (await act.allPages(reader, 100)).flat();
    expect(everything).toHaveLength(40);

    const oldest = everything.at(-1) as Extract<Activity, { verb: 'rated' }>;
    const doomed = everything.at(-2) as Extract<Activity, { verb: 'rated' }>;
    // After the first page was served: new activity, an old one is bumped, another is withdrawn.
    for (const person of people) await act.rate(person, await works.film(), 100);
    await pause();
    const bumper = people.find((person) => person.id === oldest.actor.id)!;
    await act.rate(bumper, oldest.media.id, 20);
    const remover = people.find((person) => person.id === doomed.actor.id)!;
    await act.rate(remover, doomed.media.id, null);

    const rest: Activity[] = [];
    let cursor: string | null = page1.nextCursor;
    while (cursor) {
      const res = await as(reader).get(`/v1/feed?limit=10&cursor=${encodeURIComponent(cursor)}`);
      const page: { items: Activity[]; nextCursor: string | null } = res.json();
      rest.push(...page.items);
      cursor = page.nextCursor;
    }

    const served = [...page1.items, ...rest].map((item) => item.id);
    expect(new Set(served).size).toBe(served.length);
    // Everything that was there, and neither moved up nor withdrawn, was served exactly once.
    const expected = everything
      .map((item) => item.id)
      .filter((id) => id !== oldest.id && id !== doomed.id);
    for (const id of expected) expect(served.filter((s) => s === id)).toHaveLength(1);
    expect(served).not.toContain(doomed.id);
    // Nothing newer than the first page turned up behind it.
    expect(served.length).toBeLessThanOrEqual(40);
    expect(films.length).toBe(10);
  });

  it('stops at the last page with no cursor, and an empty feed has none', async () => {
    const { reader } = await crowd(1, 2);
    const page = await act.feed(reader, '?limit=2');
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
    const none = await signup(ctx().app);
    expect((await act.feed(none)).nextCursor).toBeNull();
  });

  it('refuses a cursor that was tampered with', async () => {
    const { reader } = await crowd(1, 3);
    const page = await act.feed(reader, '?limit=1');
    const forge = (payload: object) => Buffer.from(JSON.stringify(payload)).toString('base64url');
    const at = new Date().toISOString();
    expect(
      (await as(reader).get(`/v1/feed?cursor=${forge({ at: 'yesterday', id: 'x' })}`)).statusCode,
    ).toBe(400);
    expect(
      (await as(reader).get(`/v1/feed?cursor=${forge({ at, id: 'not-an-id' })}`)).statusCode,
    ).toBe(400);
    expect((await as(reader).get(`/v1/feed?cursor=${forge({ at })}`)).statusCode).toBe(400);
    expect(page.nextCursor).toBeTruthy();
  });

  it('pages a person’s own activity the same way', async () => {
    const { people, reader } = await crowd(1, 12);
    const seenIds: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await act.profileActivity(
        reader,
        people[0]!,
        `?limit=5${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      const page: { items: Activity[]; nextCursor: string | null } = res.json();
      seenIds.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seenIds).toHaveLength(12);
    expect(new Set(seenIds).size).toBe(12);
  });
});

describe('likes', () => {
  async function liked() {
    const [author, reader] = await Promise.all([signup(ctx().app), signup(ctx().app)]);
    await act.follow(reader, author);
    await act.rate(author, await works.film(), 80);
    const [card] = (await act.feed(reader)).items;
    return { author, reader, card: card! };
  }

  it('can be given and taken back, and are counted', async () => {
    const { reader, card } = await liked();
    const like = await as(reader).post(`/v1/activities/${card.id}/like`);
    expect(like.statusCode).toBe(200);
    expect(like.json<LikeResult>()).toEqual({ liked: true, likeCount: 1 });
    expect((await as(reader).post(`/v1/activities/${card.id}/like`)).json<LikeResult>()).toEqual({
      liked: true,
      likeCount: 1,
    });
    expect((await act.feed(reader)).items[0]).toMatchObject({ likeCount: 1, likedByMe: true });
    const undone = await as(reader).del(`/v1/activities/${card.id}/like`);
    expect(undone.json<LikeResult>()).toEqual({ liked: false, likeCount: 0 });
    expect((await as(reader).del(`/v1/activities/${card.id}/like`)).statusCode).toBe(200);
    expect((await act.feed(reader)).items[0]).toMatchObject({ likeCount: 0, likedByMe: false });
  });

  it('are not given to your own activity', async () => {
    const { author, card } = await liked();
    const res = await as(author).post(`/v1/activities/${card.id}/like`);
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('own_content');
  });

  it('need an account, an activity that exists and one you may see', async () => {
    const { author, card } = await liked();
    expect((await as(null).post(`/v1/activities/${card.id}/like`)).statusCode).toBe(401);
    const stranger = await signup(ctx().app);
    expect((await as(stranger).post(`/v1/activities/${card.id}/like`)).statusCode).toBe(200);
    expect(
      (await as(stranger).post('/v1/activities/00000000-0000-7000-8000-000000000000/like'))
        .statusCode,
    ).toBe(404);
    expect((await as(stranger).post('/v1/activities/not-an-id/like')).statusCode).toBe(400);

    await as(author).patch('/v1/me/settings', { activityVisibility: 'private' });
    const other = await signup(ctx().app);
    expect((await as(other).post(`/v1/activities/${card.id}/like`)).statusCode).toBe(404);
  });

  it('can be taken back after the person blocked you or hid their activity', async () => {
    const { author, reader, card } = await liked();
    await as(reader).post(`/v1/activities/${card.id}/like`);
    await as(author).post(`/v1/users/${reader.username}/block`);
    expect((await as(reader).post(`/v1/activities/${card.id}/like`)).statusCode).toBe(404);
    const undone = await as(reader).del(`/v1/activities/${card.id}/like`);
    expect(undone.statusCode).toBe(200);
    expect(undone.json<LikeResult>().likeCount).toBe(0);
  });

  it('stay exact under parallel likes and unlikes', async () => {
    const { author, card } = await liked();
    const fans = await Promise.all(Array.from({ length: 8 }, () => signup(ctx().app)));
    await Promise.all(fans.map((fan) => as(fan).post(`/v1/activities/${card.id}/like`)));
    await Promise.all(fans.slice(0, 3).map((fan) => as(fan).del(`/v1/activities/${card.id}/like`)));
    const [row] = await sql<{ like_count: number }>(
      `SELECT like_count FROM activities WHERE id = $1`,
      [card.id],
    );
    const [truth] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM activity_likes WHERE activity_id = $1`,
      [card.id],
    );
    expect(row!.like_count).toBe(5);
    expect(truth!.n).toBe(5);
    expect(author.id).toBeTruthy();
  });
});

describe('upkeep', () => {
  it('removes activities whose subject has gone and repairs like counters', async () => {
    const [author, reader] = await Promise.all([signup(ctx().app), signup(ctx().app)]);
    await act.follow(reader, author);
    const review = await act.review(author, { mediaId: await works.film(), body: 'Gone soon.' });
    await act.rate(author, await works.film(), 60);
    const [card] = (await act.feed(reader)).items.filter((item) => item.verb === 'rated');
    await as(reader).post(`/v1/activities/${card!.id}/like`);

    // The review disappears without a trace (a purge, a restore from backup …).
    await sql(`DELETE FROM reviews WHERE id = $1`, [review.id]);
    await sql(`UPDATE activities SET like_count = 9 WHERE id = $1`, [card!.id]);
    expect(act.verbs((await act.feed(reader)).items)).toEqual(['rated']);

    expect(await ctx().app.services.activity.maintain()).toEqual({ removed: 1, repaired: 1 });
    expect(
      await sql(`SELECT 1 FROM activities WHERE verb = 'reviewed' AND actor_id = $1`, [author.id]),
    ).toHaveLength(0);
    expect((await act.feed(reader)).items[0]).toMatchObject({ likeCount: 1 });
    expect(await ctx().app.services.activity.maintain()).toEqual({ removed: 0, repaired: 0 });
  });

  it('is part of the nightly maintenance job', async () => {
    const [author, reader] = await Promise.all([signup(ctx().app), signup(ctx().app)]);
    await act.follow(reader, author);
    await act.rate(author, await works.film(), 60);
    const [card] = (await act.feed(reader)).items;
    await sql(`UPDATE activities SET like_count = 4 WHERE id = $1`, [card!.id]);
    // The job handler runs every maintenance task.
    const handlers = createJobHandlers(ctx().app.services);
    await handlers[JobName.ConversationMaintain]?.({} as never);
    const [row] = await sql<{ like_count: number }>(
      `SELECT like_count FROM activities WHERE id = $1`,
      [card!.id],
    );
    expect(row!.like_count).toBe(0);
  });

  it("takes an erased account's likes out of other people's counters, and what they were told", async () => {
    const [leaver, stayer, watcher] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    await act.follow(watcher!, stayer!);
    await act.rate(stayer!, await works.film(), 60);
    const [card] = (await act.feed(watcher!)).items;
    await as(leaver!).post(`/v1/activities/${card!.id}/like`);
    await act.follow(stayer!, leaver!);
    expect(act.verbs((await act.feed(watcher!)).items).sort()).toEqual(['followed', 'rated']);

    expect(
      (await as(leaver!).post('/v1/me/delete', { password: leaver!.password })).statusCode,
    ).toBe(202);
    await sql(`UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`, [
      leaver!.id,
    ]);
    expect(await ctx().app.services.users.purgeDueAccounts()).toBeGreaterThanOrEqual(1);

    const after = (await act.feed(watcher!)).items;
    expect(act.verbs(after)).toEqual(['rated']);
    expect(after[0]).toMatchObject({ likeCount: 0 });
    expect(await ctx().app.services.activity.maintain()).toEqual({ removed: 0, repaired: 0 });
  });
});
