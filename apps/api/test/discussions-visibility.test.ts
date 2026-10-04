import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import type { SignedUpUser } from './support/auth';
import { discussionsFor } from './support/discussions';

const ctx = useTestApp();
const d = discussionsFor(ctx);
const { as, sql, works } = d;

type Who = 'anonymous' | 'stranger' | 'follower' | 'self';

/** An author with a discussion, a stranger, and a follower; the author's settings are applied. */
async function setup(settings: Record<string, unknown> = {}) {
  const [author, stranger, follower] = await d.users(3);
  const film = await works.film();
  const thread = await d.start(author!, { mediaId: film });
  // Follow first (a private account would hold the request), then change the settings.
  await as(follower!).post(`/v1/users/${author!.username}/follow`);
  await as(author!).patch('/v1/me/settings', settings);
  const viewers: Record<Who, SignedUpUser | null> = {
    anonymous: null,
    stranger: stranger!,
    follower: follower!,
    self: author!,
  };
  return { author: author!, film, thread, viewers };
}

/** Everything a viewer can use to find the discussion, and what they may do to it. */
async function sees(fixture: Awaited<ReturnType<typeof setup>>, who: Who) {
  const viewer = fixture.viewers[who];
  const direct = (await d.readRaw(viewer, fixture.thread.id)).statusCode === 200;
  const inList = (await d.forMedia(viewer, fixture.film)).items.some(
    (item) => item.id === fixture.thread.id,
  );
  const inHub = (await d.allPages(viewer, '/v1/discussions', 100)).includes(fixture.thread.id);
  const replies =
    (await as(viewer).get(`/v1/discussions/${fixture.thread.id}/comments`)).statusCode === 200;
  return { direct, inList, inHub, replies };
}

const ALL = { direct: true, inList: true, inHub: true, replies: true };
const NONE = { direct: false, inList: false, inHub: false, replies: false };

describe('who can see a discussion (the profile rules apply to what people write)', () => {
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
      name: 'an account that asks to approve followers',
      settings: { requireFollowApproval: true },
      expected: { anonymous: NONE, stranger: NONE, follower: ALL, self: ALL },
    },
    {
      name: 'a profile for followers only',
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
    it(`follows ${name}`, async () => {
      const fixture = await setup(settings);
      for (const who of Object.keys(expected) as Who[]) {
        expect(await sees(fixture, who), who).toEqual(expected[who]);
      }
    });
  }

  it('lets only the people who can see it reply to it or vote for it', async () => {
    const fixture = await setup({ profileVisibility: 'followers' });
    const { stranger, follower } = fixture.viewers;
    expect((await d.replyRaw(stranger, fixture.thread.id, { body: 'Hi' })).statusCode).toBe(404);
    expect((await d.vote(stranger, fixture.thread.id)).statusCode).toBe(404);
    expect((await d.replyRaw(follower, fixture.thread.id, { body: 'Hi' })).statusCode).toBe(201);
    expect((await d.vote(follower, fixture.thread.id)).statusCode).toBe(200);
  });

  it('applies the same rules to a person’s discussions', async () => {
    const [author, stranger] = await d.users(2);
    const person = await works.person();
    const slug = (
      await sql<{ slug: string }>(`SELECT slug FROM people WHERE id = $1`, [person])
    )[0]!.slug;
    const thread = await d.start(author!, { personId: person });
    expect((await d.forPerson(stranger!, slug)).items.map((item) => item.id)).toEqual([thread.id]);
    await as(author!).patch('/v1/me/settings', { profileVisibility: 'private' });
    expect((await d.forPerson(stranger!, slug)).items).toEqual([]);
    expect((await d.forPerson(author!, slug)).items.map((item) => item.id)).toEqual([thread.id]);
  });
});

describe('blocking', () => {
  it('hides discussions between the two people, both ways, and ends votes and replies', async () => {
    const [author, blocked, bystander] = await d.users(3);
    const film = await works.film();
    const mine = await d.start(author!, { mediaId: film });
    const theirs = await d.start(blocked!, { mediaId: film });
    await d.vote(blocked!, mine.id);
    await d.reply(blocked!, mine.id, 'Before the block.');
    expect((await as(author!).post(`/v1/users/${blocked!.username}/block`)).statusCode).toBe(204);

    expect((await d.readRaw(blocked!, mine.id)).statusCode).toBe(404);
    expect((await d.vote(blocked!, mine.id)).statusCode).toBe(404);
    expect((await d.replyRaw(blocked!, mine.id, { body: 'Hi' })).statusCode).toBe(404);
    expect((await as(blocked!).get(`/v1/discussions/${mine.id}/comments`)).statusCode).toBe(404);
    // ...and the blocker no longer sees theirs.
    expect((await d.readRaw(author!, theirs.id)).statusCode).toBe(404);
    expect((await d.forMedia(blocked!, film)).items.map((item) => item.id)).toEqual([theirs.id]);
    expect((await d.forMedia(author!, film)).items.map((item) => item.id)).toEqual([mine.id]);
    // A bystander sees both.
    expect((await d.forMedia(bystander!, film)).items.map((item) => item.id).sort()).toEqual(
      [mine.id, theirs.id].sort(),
    );

    // Taking a vote back still works for the blocked, and unblocking brings it all back.
    expect((await d.unvote(blocked!, mine.id)).statusCode).toBe(200);
    expect((await as(author!).del(`/v1/users/${blocked!.username}/block`)).statusCode).toBe(204);
    expect((await d.readRaw(blocked!, mine.id)).statusCode).toBe(200);
  });

  it('leaves out replies by people the viewer has blocked, keeping the rest of the thread', async () => {
    const [author, viewer, nuisance, friend] = await d.users(4);
    const thread = await d.start(author!, { mediaId: await works.film() });
    const rude = await d.reply(nuisance!, thread.id, 'Rude.');
    const kind = await d.reply(friend!, thread.id, 'Kind.');
    await as(viewer!).post(`/v1/users/${nuisance!.username}/block`);
    expect((await d.repliesOf(viewer!, thread.id)).items.map((item) => item.id)).toEqual([kind.id]);
    expect((await d.repliesOf(author!, thread.id)).items.map((item) => item.id)).toEqual([
      rude.id,
      kind.id,
    ]);
  });

  it('does not hide a discussion from someone who only muted its author', async () => {
    const [author, viewer] = await d.users(2);
    const film = await works.film();
    const thread = await d.start(author!, { mediaId: film });
    expect((await as(viewer!).post(`/v1/users/${author!.username}/mute`)).statusCode).toBe(204);
    expect((await d.forMedia(viewer!, film)).items.map((item) => item.id)).toEqual([thread.id]);
  });
});

describe('accounts that go away', () => {
  it('hides the discussions of a deactivated account until it comes back', async () => {
    const [author, viewer] = await d.users(2);
    const film = await works.film();
    const thread = await d.start(author!, { mediaId: film });
    await sql(
      `UPDATE users SET status = 'deactivated', deletion_requested_at = now() WHERE id = $1`,
      [author!.id],
    );
    expect((await d.readRaw(viewer!, thread.id)).statusCode).toBe(404);
    expect((await d.forMedia(viewer!, film)).items).toEqual([]);
    await sql(`UPDATE users SET status = 'active', deletion_requested_at = NULL WHERE id = $1`, [
      author!.id,
    ]);
    expect((await d.readRaw(viewer!, thread.id)).statusCode).toBe(200);
  });

  it('hides a discussion whose work is hidden as adult or merged away', async () => {
    const [author, viewer] = await d.users(2);
    const film = await works.film();
    const survivor = await works.film();
    const thread = await d.start(author!, { mediaId: film });
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [film]);
    expect((await d.readRaw(viewer!, thread.id)).statusCode).toBe(404);
    expect((await as(viewer!).get(`/v1/media/${film}/discussions`)).statusCode).toBe(404);
    expect((await d.hub(viewer!)).items.some((item) => item.id === thread.id)).toBe(false);
    expect((await d.replyRaw(viewer!, thread.id, { body: 'Hi' })).statusCode).toBe(404);
    await sql(`UPDATE media SET is_adult = false, merged_into_id = $2 WHERE id = $1`, [
      film,
      survivor,
    ]);
    expect((await d.readRaw(viewer!, thread.id)).statusCode).toBe(404);
  });
});

describe('replies by people with closed profiles', () => {
  it('leave a private account’s reply out for strangers and keep it for its followers', async () => {
    const [author, closed, stranger, follower] = await d.users(4);
    const thread = await d.start(author!, { mediaId: await works.film() });
    await as(follower!).post(`/v1/users/${closed!.username}/follow`);
    await as(closed!).patch('/v1/me/settings', { profileVisibility: 'followers' });
    const mine = await d.reply(closed!, thread.id, 'From a closed profile.');
    const open = await d.reply(author!, thread.id, 'From an open one.');
    expect((await d.repliesOf(stranger!, thread.id)).items.map((item) => item.id)).toEqual([
      open.id,
    ]);
    expect((await d.repliesOf(follower!, thread.id)).items.map((item) => item.id)).toEqual([
      mine.id,
      open.id,
    ]);
    expect((await d.repliesOf(closed!, thread.id)).items).toHaveLength(2);
  });
});
