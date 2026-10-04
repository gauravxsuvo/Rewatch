import type { List, Page } from '@rewatch/contracts';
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
type Visibility = 'public' | 'unlisted' | 'private';
const WHO: Who[] = ['anonymous', 'stranger', 'follower', 'self'];

/** An author with a list holding one work, a stranger, and a follower; the author's settings are applied. */
async function setup(visibility: Visibility, settings: Record<string, unknown> = {}) {
  const [author, stranger, follower] = await Promise.all(
    Array.from({ length: 3 }, () => signup(ctx().app)),
  );
  const film = await works.film();
  const created = await as(author!).post('/v1/lists', { title: 'Visible?', visibility });
  const list = created.json<List>();
  await as(author!).post(`/v1/lists/${list.id}/items`, { mediaId: film });
  // Follow first (a private account would hold the request), then change the settings.
  await as(follower!).post(`/v1/users/${author!.username}/follow`);
  await as(author!).patch('/v1/me/settings', settings);
  const viewers: Record<Who, SignedUpUser | null> = {
    anonymous: null,
    stranger: stranger!,
    follower: follower!,
    self: author!,
  };
  return { author: author!, stranger: stranger!, follower: follower!, film, list, viewers };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

/** Every way a viewer can come across the list. */
async function sees(fixture: Fixture, who: Who) {
  const viewer = fixture.viewers[who];
  const { author, list, film } = fixture;
  const ok = (res: { statusCode: number }) => res.statusCode === 200;
  const listed = async (url: string) => {
    const res = await as(viewer).get(url);
    return ok(res) && res.json<Page<List>>().items.some((item) => item.id === list.id);
  };
  return {
    direct: ok(await as(viewer).get(`/v1/lists/${list.id}`)),
    bySlug: ok(await as(viewer).get(`/v1/users/${author.username}/lists/${list.slug}`)),
    items: ok(await as(viewer).get(`/v1/lists/${list.id}/items`)),
    onProfile: await listed(`/v1/users/${author.username}/lists`),
    onWork: await listed(`/v1/media/${film}/lists`),
  };
}

const ALL = { direct: true, bySlug: true, items: true, onProfile: true, onWork: true };
const NONE = { direct: false, bySlug: false, items: false, onProfile: false, onWork: false };
/** Reachable by link, but not listed anywhere. */
const LINK_ONLY = { direct: true, bySlug: true, items: true, onProfile: false, onWork: false };

describe('who can open a list', () => {
  const profiles: Array<{
    name: string;
    settings: Record<string, unknown>;
    /** Who the owner's profile lets in. */
    open: Record<Who, boolean>;
  }> = [
    {
      name: 'a public profile',
      settings: {},
      open: { anonymous: true, stranger: true, follower: true, self: true },
    },
    {
      name: 'a private account (follow approval)',
      settings: { requireFollowApproval: true },
      open: { anonymous: false, stranger: false, follower: true, self: true },
    },
    {
      name: 'a profile limited to followers',
      settings: { profileVisibility: 'followers' },
      open: { anonymous: false, stranger: false, follower: true, self: true },
    },
    {
      name: 'a private profile',
      settings: { profileVisibility: 'private' },
      open: { anonymous: false, stranger: false, follower: false, self: true },
    },
  ];

  for (const profile of profiles) {
    it(`handles a public list on ${profile.name}`, async () => {
      const fixture = await setup('public', profile.settings);
      for (const who of WHO) {
        expect(await sees(fixture, who), who).toEqual(profile.open[who] ? ALL : NONE);
      }
    });

    it(`handles an unlisted list on ${profile.name}: anyone with the link, never on a page`, async () => {
      const fixture = await setup('unlisted', profile.settings);
      for (const who of WHO) {
        const seen = await sees(fixture, who);
        // The owner finds their own unlisted list on their profile; no one else does.
        const expected = who === 'self' ? { ...LINK_ONLY, onProfile: true } : LINK_ONLY;
        expect(seen, who).toEqual(expected);
      }
    });

    it(`handles a private list on ${profile.name}: the owner only`, async () => {
      const fixture = await setup('private', profile.settings);
      for (const who of WHO) {
        const expected =
          who === 'self'
            ? { direct: true, bySlug: true, items: true, onProfile: true, onWork: false }
            : NONE;
        expect(await sees(fixture, who), who).toEqual(expected);
      }
    });
  }

  it('applies the same rule as the profile resolver, for every setting and viewer', async () => {
    for (const profile of profiles) {
      const fixture = await setup('public', profile.settings);
      for (const who of WHO) {
        const viewer = fixture.viewers[who];
        const access = await ctx().app.services.social.profileAccess(
          viewer?.id ?? null,
          fixture.author.id,
        );
        const viaPolicy = access?.lists === true;
        const viaSql = (await as(viewer).get(`/v1/lists/${fixture.list.id}`)).statusCode === 200;
        expect(viaSql, `${profile.name} / ${who}`).toBe(viaPolicy);
      }
    }
  });

  it('hides everything from someone who blocked, or is blocked by, the owner', async () => {
    for (const visibility of ['public', 'unlisted'] as const) {
      const fixture = await setup(visibility);
      expect(await sees(fixture, 'stranger')).not.toEqual(NONE);
      await as(fixture.author).post(`/v1/users/${fixture.stranger.username}/block`);
      expect(await sees(fixture, 'stranger'), `blocked by owner (${visibility})`).toEqual(NONE);
      await as(fixture.author).del(`/v1/users/${fixture.stranger.username}/block`);
      await as(fixture.stranger).post(`/v1/users/${fixture.author.username}/block`);
      expect(await sees(fixture, 'stranger'), `owner blocked (${visibility})`).toEqual(NONE);
      // Others are unaffected.
      expect((await sees(fixture, 'follower')).direct).toBe(true);
    }
  });

  it('hides the lists of deactivated and banned accounts, and keeps suspended ones', async () => {
    for (const visibility of ['public', 'unlisted'] as const) {
      const fixture = await setup(visibility);
      const before = await sees(fixture, 'stranger');
      await sql(
        `UPDATE users SET status = 'suspended', suspended_until = now() + interval '7 days' WHERE id = $1`,
        [fixture.author.id],
      );
      expect(await sees(fixture, 'stranger'), `suspended (${visibility})`).toEqual(before);
      for (const status of ['deactivated', 'banned']) {
        await sql(`UPDATE users SET status = $2, suspended_until = NULL WHERE id = $1`, [
          fixture.author.id,
          status,
        ]);
        expect(await sees(fixture, 'stranger'), `${status} (${visibility})`).toEqual(NONE);
        expect(await sees(fixture, 'follower'), `${status} (${visibility})`).toEqual(NONE);
      }
    }
  });

  it('hides a moderated list from everyone but its owner, who reads it with a notice and cannot change it', async () => {
    const fixture = await setup('public');
    await sql(`UPDATE lists SET moderation_state = 'hidden' WHERE id = $1`, [fixture.list.id]);
    for (const who of WHO) {
      expect(await sees(fixture, who), who).toEqual(
        // The owner reaches the list itself and their profile, never the work's public lists
        // or the items (the page does not offer an editor for it).
        who === 'self'
          ? { direct: true, bySlug: true, items: false, onProfile: true, onWork: false }
          : NONE,
      );
    }
    // The owner cannot rework it back into view (moderators decide), only delete it.
    const edit = await as(fixture.author).patch(`/v1/lists/${fixture.list.id}`, { title: 'Back' });
    expect(edit.statusCode).toBe(409);
    expect(edit.json().error.code).toBe('content_moderated');
  });

  it('follows a change of visibility straight away', async () => {
    const fixture = await setup('public');
    expect(await sees(fixture, 'stranger')).toEqual(ALL);
    const edit = (visibility: Visibility) =>
      as(fixture.author).patch(`/v1/lists/${fixture.list.id}`, { visibility });
    await edit('private');
    expect(await sees(fixture, 'stranger')).toEqual(NONE);
    await edit('unlisted');
    expect(await sees(fixture, 'stranger')).toEqual(LINK_ONLY);
    await edit('public');
    expect(await sees(fixture, 'stranger')).toEqual(ALL);
  });

  it('shows who owns a list the viewer can open, and what the viewer has done to it', async () => {
    const fixture = await setup('public');
    await as(fixture.stranger).post(`/v1/lists/${fixture.list.id}/like`);
    await as(fixture.stranger).post(`/v1/lists/${fixture.list.id}/save`);
    const res = await as(fixture.stranger).get(`/v1/lists/${fixture.list.id}`);
    expect(res.json<List>()).toMatchObject({
      owner: { username: fixture.author.username },
      likedByMe: true,
      savedByMe: true,
      likeCount: 1,
      saveCount: 1,
    });
  });
});
