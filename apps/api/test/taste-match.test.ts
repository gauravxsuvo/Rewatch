import { TASTE_COMPONENTS, TASTE_MIN_TITLES, TASTE_PEOPLE_MIN_SCORE } from '@rewatch/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { tasteHelpers } from './support/taste';

const ctx = useTestApp();
const t = tasteHelpers(ctx);
const { as, sql, works } = t;

/** A catalog with three kinds of film and the personas who watch them. */
const scifi: string[] = [];
const horror: string[] = [];
const romance: string[] = [];
let ada: SignedUpUser;
let twin: SignedUpUser;
let near: SignedUpUser;
let opposite: SignedUpUser;
let spooky: SignedUpUser;
let cold: SignedUpUser;

const LOVED = [100, 90, 100, 90, 80, 100, 90, 80, 90, 100];

beforeAll(async () => {
  const villeneuve = await works.person('Denis Villeneuve');
  const nolan = await works.person('Christopher Nolan');
  const aster = await works.person('Ari Aster');
  for (let index = 0; index < 10; index += 1) {
    scifi.push(
      await t.film({
        genres: ['science-fiction', index % 2 ? 'drama' : 'thriller'],
        director: index < 5 ? villeneuve : nolan,
        year: index < 5 ? 2015 : 2005,
      }),
    );
  }
  for (let index = 0; index < 8; index += 1) {
    horror.push(await t.film({ genres: ['horror', 'thriller'], director: aster, year: 2018 }));
  }
  for (let index = 0; index < 6; index += 1) {
    romance.push(await t.film({ genres: ['romance', 'comedy'], year: 1998 }));
  }

  ada = await signup(ctx().app);
  twin = await signup(ctx().app);
  near = await signup(ctx().app);
  opposite = await signup(ctx().app);
  spooky = await signup(ctx().app);
  cold = await signup(ctx().app);

  for (const [index, id] of scifi.entries()) {
    await t.rate(ada, id, LOVED[index]!);
    await t.rate(twin, id, LOVED[index]!);
    await t.rate(opposite, id, 110 - LOVED[index]!);
  }
  // The near twin saw eight of the ten, a notch off on every one.
  for (const [index, id] of scifi.slice(0, 8).entries()) {
    await t.rate(near, id, Math.max(10, Math.min(100, LOVED[index]! + (index % 2 ? -10 : 10))));
  }
  for (const [index, id] of horror.entries()) await t.rate(spooky, id, [90, 100, 80][index % 3]!);
  for (const id of romance.slice(0, 2)) await t.rate(spooky, id, 60);
  await t.rate(cold, scifi[0]!, 100);
  await t.rate(cold, scifi[1]!, 100);
});

describe('a taste match', () => {
  it('needs an account, someone else, and someone who exists', async () => {
    expect((await t.matchRaw(null, ada)).statusCode).toBe(401);
    expect((await t.matchRaw(ada, ada)).statusCode).toBe(400);
    expect((await as(ada).get('/v1/taste/match/nobody_here_1')).statusCode).toBe(404);
  });

  it('is not ready when either of them has too few titles, and says who', async () => {
    const newcomer = await signup(ctx().app);
    const mine = await t.matchOf(newcomer, ada);
    expect(mine).toMatchObject({
      status: 'you_need_more',
      need: TASTE_MIN_TITLES,
      yourTitles: 0,
      theirTitles: 10,
      score: null,
      components: [],
    });
    const theirs = await t.matchOf(ada, cold);
    expect(theirs).toMatchObject({
      status: 'they_need_more',
      yourTitles: 10,
      theirTitles: 2,
      score: null,
    });
  });

  it('gives people with the same taste a high score, and the same one from either side', async () => {
    const forward = await t.matchOf(ada, twin);
    const backward = await t.matchOf(twin, ada);
    expect(forward.status).toBe('ready');
    expect(forward.score).toBeGreaterThanOrEqual(80);
    expect(backward.score).toBe(forward.score);
    expect(forward.confidence).toBeGreaterThan(0.8);
    expect(forward.coRated).toBe(10);
    expect(forward.lovedTogether).toBe(10);
  });

  it('puts twins above near twins, near twins above strangers, and opposites at the bottom', async () => {
    const [twinScore, nearScore, spookyScore, oppositeScore] = (
      await Promise.all([
        t.matchOf(ada, twin),
        t.matchOf(ada, near),
        t.matchOf(ada, spooky),
        t.matchOf(ada, opposite),
      ])
    ).map((match) => match.score!) as [number, number, number, number];
    expect(twinScore).toBeGreaterThan(nearScore);
    expect(nearScore).toBeGreaterThanOrEqual(50);
    expect(nearScore).toBeGreaterThan(spookyScore);
    expect(spookyScore).toBeLessThanOrEqual(10);
    expect(oppositeScore).toBeLessThanOrEqual(15);
  });

  it('splits the score into its three parts, each with a weight and how well backed it is', async () => {
    const match = await t.matchOf(ada, near);
    expect(match.components.map((part) => part.key)).toEqual([...TASTE_COMPONENTS]);
    expect(match.components.reduce((sum, part) => sum + part.weight, 0)).toBeCloseTo(1, 10);
    for (const part of match.components) {
      expect(part.confidence).toBeGreaterThan(0);
      expect(part.confidence).toBeLessThanOrEqual(1);
      expect(part.value).not.toBeNull();
    }
    const ratings = match.components.find((part) => part.key === 'ratings')!;
    expect(ratings.value).toBeGreaterThan(40);
    expect(match.coRated).toBe(8);
  });

  it('shows what they both love, least seen first, with both ratings', async () => {
    const match = await t.matchOf(ada, twin);
    expect(match.sharedLoves.length).toBeGreaterThan(0);
    expect(match.sharedLoves.length).toBeLessThanOrEqual(6);
    for (const entry of match.sharedLoves) {
      expect(scifi).toContain(entry.media.id);
      expect(entry.you).toBeGreaterThanOrEqual(80);
      expect(entry.them).toBeGreaterThanOrEqual(80);
      expect(entry.media.title).toBeTruthy();
    }
  });

  it('shows where they rate far apart, the widest gap first', async () => {
    const match = await t.matchOf(ada, opposite);
    expect(match.disagreements.length).toBeGreaterThan(0);
    const gaps = match.disagreements.map((entry) => Math.abs(entry.you! - entry.them!));
    expect(gaps.every((gap) => gap >= 30)).toBe(true);
    expect(gaps).toEqual([...gaps].sort((a, b) => b - a));
    expect(match.components.find((part) => part.key === 'ratings')!.value).toBeLessThan(0);
    // Agreeing people have none.
    expect((await t.matchOf(ada, twin)).disagreements).toEqual([]);
  });

  it('names what they lean towards together and what marks only one of them', async () => {
    const together = await t.matchOf(ada, near);
    expect(together.sharedTraits.map((trait) => trait.label)).toContain('Science Fiction');
    const apart = await t.matchOf(ada, spooky);
    expect(apart.sharedTraits.map((trait) => trait.label)).not.toContain('Science Fiction');
    expect(apart.theirs.map((trait) => trait.label)).toContain('Horror');
    expect(apart.yours.map((trait) => trait.label)).toContain('Science Fiction');
    for (const trait of [...apart.theirs, ...apart.yours, ...together.sharedTraits]) {
      expect(trait.strength).toBeGreaterThanOrEqual(1);
      expect(trait.strength).toBeLessThanOrEqual(100);
    }
  });

  it('is worked out afresh every time: rating a shared film differently moves the score', async () => {
    const reader = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(reader, id, LOVED[index]!);
    const before = (await t.matchOf(reader, ada)).score!;
    for (const id of scifi.slice(0, 6)) await t.rate(reader, id, 10);
    const after = (await t.matchOf(reader, ada)).score!;
    expect(after).toBeLessThan(before);
  });

  it('is stored once for the pair, in key order, for the lists', async () => {
    const match = await t.matchOf(ada, near);
    const [a, b] = ada.id < near.id ? [ada.id, near.id] : [near.id, ada.id];
    const rows = await sql<{ score: number; co_rated: number; loved_together: number }>(
      `SELECT score, co_rated, loved_together FROM taste_matches WHERE user_a = $1 AND user_b = $2`,
      [a, b],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      score: match.score,
      co_rated: match.coRated,
      loved_together: match.lovedTogether,
    });
  });
});

describe('who may be matched', () => {
  async function hidden(settings: Record<string, unknown>) {
    const owner = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(owner, id, LOVED[index]!);
    await t.hide(owner, settings);
    return owner;
  }

  it('is a 404 for someone whose ratings are private, whose diary is private, or who blocked you', async () => {
    const ratings = await hidden({ ratingsVisibility: 'private' });
    const diary = await hidden({ diaryVisibility: 'private' });
    const privateAccount = await hidden({ requireFollowApproval: true });
    expect((await t.matchRaw(ada, ratings)).statusCode).toBe(404);
    expect((await t.matchRaw(ada, diary)).statusCode).toBe(404);
    expect((await t.matchRaw(ada, privateAccount)).statusCode).toBe(404);

    const blocker = await hidden({});
    await as(blocker).post(`/v1/users/${ada.username}/block`);
    expect((await t.matchRaw(ada, blocker)).statusCode).toBe(404);
  });

  it('opens up to a follower when the setting says followers', async () => {
    const owner = await hidden({ ratingsVisibility: 'followers' });
    const follower = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(follower, id, LOVED[index]!);
    expect((await t.matchRaw(follower, owner)).statusCode).toBe(404);
    expect((await as(follower).post(`/v1/users/${owner.username}/follow`)).statusCode).toBeLessThan(
      300,
    );
    const match = await t.matchOf(follower, owner);
    expect(match.status).toBe('ready');
  });

  it('does not depend on the viewer sharing their own ratings', async () => {
    const quiet = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(quiet, id, LOVED[index]!);
    await t.hide(quiet, { ratingsVisibility: 'private', diaryVisibility: 'private' });
    expect((await t.matchOf(quiet, twin)).status).toBe('ready');
  });
});

describe('people with your taste', () => {
  it('needs an account and says when there is not enough to go on', async () => {
    expect((await t.peopleRaw(null)).statusCode).toBe(401);
    const newcomer = await signup(ctx().app);
    expect(await t.peopleOf(newcomer)).toEqual({
      ready: false,
      need: TASTE_MIN_TITLES,
      titles: 0,
      items: [],
    });
  });

  it('lists the closest taste first, with how and why', async () => {
    const viewer = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(viewer, id, LOVED[index]!);
    const result = await t.peopleOf(viewer);
    expect(result.ready).toBe(true);
    expect(result.titles).toBe(10);
    const names = result.items.map((item) => item.user.username);
    expect(names).toEqual(expect.arrayContaining([ada.username, twin.username, near.username]));
    const scores = result.items.map((item) => item.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const first = result.items.find((item) => item.user.username === twin.username)!;
    expect(first.score).toBeGreaterThanOrEqual(80);
    expect(first.lovedTogether).toBe(10);
    expect(first.coRated).toBe(10);
    expect(first.traits).toContain('Science Fiction');
    expect(first.user.id).toBe(twin.id);
    expect(new Date(first.computedAt).getTime()).toBeGreaterThan(0);
    // Someone with too few titles, someone who rates the opposite way and the viewer are not suggested as a match.
    expect(names).not.toContain(cold.username);
    expect(names).not.toContain(viewer.username);
    // Nor anyone whose taste is nothing like the viewer's (the horror fan, the opposite rater).
    expect(names).not.toContain(spooky.username);
    expect(names).not.toContain(opposite.username);
    for (const item of result.items)
      expect(item.score).toBeGreaterThanOrEqual(TASTE_PEOPLE_MIN_SCORE);
  });

  it('never offers people who are not open to the viewer, blocked, muted or already followed', async () => {
    const viewer = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(viewer, id, LOVED[index]!);
    const clone = async (settings: Record<string, unknown> = {}) => {
      const user = await signup(ctx().app);
      for (const [index, id] of scifi.entries()) await t.rate(user, id, LOVED[index]!);
      if (Object.keys(settings).length > 0) await t.hide(user, settings);
      return user;
    };
    const open = await clone();
    const privateRatings = await clone({ ratingsVisibility: 'private' });
    const privateDiary = await clone({ diaryVisibility: 'private' });
    const privateAccount = await clone({ requireFollowApproval: true });
    const followed = await clone();
    const muted = await clone();
    const blocked = await clone();
    const blockedMe = await clone();
    const pending = await clone({ requireFollowApproval: true });
    await t.settle();

    await as(viewer).post(`/v1/users/${followed.username}/follow`);
    await as(viewer).post(`/v1/users/${muted.username}/mute`);
    await as(viewer).post(`/v1/users/${blocked.username}/block`);
    await as(blockedMe).post(`/v1/users/${viewer.username}/block`);
    await as(viewer).post(`/v1/users/${pending.username}/follow`);

    const names = (await t.peopleOf(viewer)).items.map((item) => item.user.username);
    expect(names).toContain(open.username);
    for (const hiddenOne of [
      privateRatings,
      privateDiary,
      privateAccount,
      followed,
      muted,
      blocked,
      blockedMe,
      pending,
    ]) {
      expect(names, hiddenOne.username).not.toContain(hiddenOne.username);
    }
  });

  it('drops someone the moment they close their ratings or the viewer follows them', async () => {
    const viewer = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(viewer, id, LOVED[index]!);
    const friend = await signup(ctx().app);
    const shy = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) {
      await t.rate(friend, id, LOVED[index]!);
      await t.rate(shy, id, LOVED[index]!);
    }
    await t.settle();
    const before = (await t.peopleOf(viewer, '?limit=30')).items.map((item) => item.user.username);
    expect(before).toEqual(expect.arrayContaining([friend.username, shy.username]));

    await t.hide(shy, { ratingsVisibility: 'private' });
    await as(viewer).post(`/v1/users/${friend.username}/follow`);
    const after = (await t.peopleOf(viewer, '?limit=30')).items.map((item) => item.user.username);
    expect(after).not.toContain(shy.username);
    expect(after).not.toContain(friend.username);
  });

  it('offers nobody when nobody is close, and honours the limit', async () => {
    const loner = await signup(ctx().app);
    for (let index = 0; index < 6; index += 1) {
      await t.rate(loner, await t.film({ genres: ['western'], year: 1960 }), 90);
    }
    const lonely = await t.peopleOf(loner);
    expect(lonely.ready).toBe(true);
    for (const item of lonely.items)
      expect(item.score).toBeGreaterThanOrEqual(TASTE_PEOPLE_MIN_SCORE);

    const viewer = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(viewer, id, LOVED[index]!);
    expect((await t.peopleOf(viewer, '?limit=2')).items.length).toBeLessThanOrEqual(2);
    for (const query of ['?limit=0', '?limit=31', '?limit=abc']) {
      expect((await t.peopleRaw(viewer, query)).statusCode, query).toBe(400);
    }
  });

  it('works the list out when it is opened, then leaves it for a few hours unless the viewer changes', async () => {
    const viewer = await signup(ctx().app);
    for (const [index, id] of scifi.entries()) await t.rate(viewer, id, LOVED[index]!);
    const stamp = async () =>
      (
        await sql<{ at: string | null }>(
          `SELECT matches_computed_at::text AS at FROM user_taste WHERE user_id = $1`,
          [viewer.id],
        )
      )[0]!.at;
    await t.peopleOf(viewer);
    const first = await stamp();
    expect(first).not.toBeNull();
    await t.peopleOf(viewer);
    expect(await stamp()).toBe(first);

    await t.rate(viewer, horror[0]!, 100);
    await t.peopleOf(viewer);
    expect(await stamp()).not.toBe(first);
  });
});
