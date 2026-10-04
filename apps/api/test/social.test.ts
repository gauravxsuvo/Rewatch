import type { Page, Profile, UserSummary } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { TEST_ORIGIN, useTestApp } from './support/app';
import { browser, signup, type SignedUpUser } from './support/auth';

const ctx = useTestApp();

const sql = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) =>
  ctx()
    .database.pool.query<R>(text, params)
    .then((r) => r.rows);

function as(user: SignedUpUser | null) {
  const headers = user ? browser(user.cookie) : { origin: TEST_ORIGIN };
  // Each user is its own client (per-IP rate limits apply to the social graph).
  const remoteAddress = user?.ip ?? '127.0.0.1';
  return {
    get: (url: string) => ctx().app.inject({ method: 'GET', url, headers, remoteAddress }),
    post: (url: string, payload?: Record<string, unknown>) =>
      ctx().app.inject({
        method: 'POST',
        url,
        headers,
        remoteAddress,
        ...(payload ? { payload } : {}),
      }),
    patch: (url: string, payload: Record<string, unknown>) =>
      ctx().app.inject({ method: 'PATCH', url, headers, remoteAddress, payload }),
    del: (url: string) => ctx().app.inject({ method: 'DELETE', url, headers, remoteAddress }),
  };
}

const counts = async (user: SignedUpUser) =>
  (await as(user).get(`/v1/users/${user.username}`)).json<Profile>().counts;

async function makePrivate(user: SignedUpUser) {
  const res = await as(user).patch('/v1/me/settings', { requireFollowApproval: true });
  expect(res.statusCode).toBe(200);
}

describe('following', () => {
  it('is idempotent and keeps counters exact', async () => {
    const [alice, bob] = [await signup(ctx().app), await signup(ctx().app)];
    for (let i = 0; i < 2; i++) {
      const res = await as(alice).post(`/v1/users/${bob.username}/follow`);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'accepted' });
    }
    expect(await counts(bob)).toEqual({ followers: 1, following: 0 });
    expect(await counts(alice)).toEqual({ followers: 0, following: 1 });

    const profile = (await as(alice).get(`/v1/users/${bob.username}`)).json<Profile>();
    expect(profile.relationship).toMatchObject({
      following: 'accepted',
      followedBy: false,
      isSelf: false,
    });

    for (let i = 0; i < 2; i++) {
      expect((await as(alice).del(`/v1/users/${bob.username}/follow`)).statusCode).toBe(204);
    }
    expect(await counts(bob)).toEqual({ followers: 0, following: 0 });
  });

  it('rejects following yourself and unknown or hidden users', async () => {
    const alice = await signup(ctx().app);
    const self = await as(alice).post(`/v1/users/${alice.username}/follow`);
    expect(self.statusCode).toBe(400);
    expect(self.json().error.code).toBe('cannot_follow_self');
    expect((await as(alice).post('/v1/users/nobody_here_at_all/follow')).statusCode).toBe(404);

    const gone = await signup(ctx().app);
    await sql(`UPDATE users SET status = 'deactivated' WHERE id = $1`, [gone.id]);
    expect((await as(alice).post(`/v1/users/${gone.username}/follow`)).statusCode).toBe(404);
  });

  it('needs a session and a valid origin', async () => {
    const bob = await signup(ctx().app);
    expect((await as(null).post(`/v1/users/${bob.username}/follow`)).statusCode).toBe(401);
    const alice = await signup(ctx().app);
    const crossSite = await ctx().app.inject({
      method: 'POST',
      url: `/v1/users/${bob.username}/follow`,
      headers: { cookie: alice.cookie, origin: 'https://evil.example' },
    });
    expect(crossSite.statusCode).toBe(403);
  });

  it('is denied to suspended accounts, while blocking stays possible', async () => {
    const [alice, bob] = [await signup(ctx().app), await signup(ctx().app)];
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [alice.id],
    );
    expect((await as(alice).post(`/v1/users/${bob.username}/follow`)).json().error.code).toBe(
      'account_suspended',
    );
    expect((await as(alice).post(`/v1/users/${bob.username}/block`)).statusCode).toBe(204);
  });

  it('counts exactly under concurrent follows', async () => {
    const star = await signup(ctx().app);
    const fans = await Promise.all(Array.from({ length: 12 }, () => signup(ctx().app)));
    // Every fan follows twice at once: 24 concurrent requests, 12 edges.
    await Promise.all(
      fans.flatMap((fan) => [
        as(fan).post(`/v1/users/${star.username}/follow`),
        as(fan).post(`/v1/users/${star.username}/follow`),
      ]),
    );
    expect(await counts(star)).toEqual({ followers: 12, following: 0 });
    await Promise.all(
      fans.slice(0, 5).map((fan) => as(fan).del(`/v1/users/${star.username}/follow`)),
    );
    expect(await counts(star)).toEqual({ followers: 7, following: 0 });
    expect(
      await sql(`SELECT count(*)::int AS n FROM follows WHERE followee_id = $1`, [star.id]),
    ).toEqual([{ n: 7 }]);
  });
});

describe('private accounts', () => {
  it('turn follows into requests that can be approved or declined', async () => {
    const owner = await signup(ctx().app);
    await makePrivate(owner);
    const [alice, bob] = [await signup(ctx().app), await signup(ctx().app)];

    expect((await as(alice).post(`/v1/users/${owner.username}/follow`)).json()).toEqual({
      status: 'pending',
    });
    expect((await as(bob).post(`/v1/users/${owner.username}/follow`)).json()).toEqual({
      status: 'pending',
    });
    expect(await counts(owner)).toEqual({ followers: 0, following: 0 });

    const requests = (await as(owner).get('/v1/me/follow-requests')).json<{
      items: Array<{ user: UserSummary }>;
    }>();
    expect(requests.items.map((r) => r.user.username).sort()).toEqual(
      [alice.username, bob.username].sort(),
    );

    expect((await as(owner).post(`/v1/me/follow-requests/${alice.id}`)).statusCode).toBe(204);
    expect((await as(owner).del(`/v1/me/follow-requests/${bob.id}`)).statusCode).toBe(204);
    expect((await as(owner).post(`/v1/me/follow-requests/${bob.id}`)).statusCode).toBe(404);
    expect(await counts(owner)).toEqual({ followers: 1, following: 0 });
    expect(await counts(alice)).toEqual({ followers: 0, following: 1 });

    // Nobody else can approve on the owner's behalf.
    const carol = await signup(ctx().app);
    await as(carol).post(`/v1/users/${owner.username}/follow`);
    expect((await as(alice).post(`/v1/me/follow-requests/${carol.id}`)).statusCode).toBe(404);
  });

  it('accept pending requests when approval is turned off', async () => {
    const owner = await signup(ctx().app);
    await makePrivate(owner);
    const fans = [await signup(ctx().app), await signup(ctx().app)];
    for (const fan of fans) await as(fan).post(`/v1/users/${owner.username}/follow`);
    await as(owner).patch('/v1/me/settings', { requireFollowApproval: false });
    expect(await counts(owner)).toEqual({ followers: 2, following: 0 });
    expect(await counts(fans[0]!)).toEqual({ followers: 0, following: 1 });
    expect((await as(owner).get('/v1/me/follow-requests')).json().items).toEqual([]);
  });

  it('withdrawing a request leaves counters untouched', async () => {
    const owner = await signup(ctx().app);
    await makePrivate(owner);
    const fan = await signup(ctx().app);
    await as(fan).post(`/v1/users/${owner.username}/follow`);
    expect((await as(fan).del(`/v1/users/${owner.username}/follow`)).statusCode).toBe(204);
    expect(await counts(owner)).toEqual({ followers: 0, following: 0 });
  });
});

describe('blocking', () => {
  it('removes follows both ways, prevents re-following and hides profiles', async () => {
    const [alice, bob] = [await signup(ctx().app), await signup(ctx().app)];
    await as(alice).post(`/v1/users/${bob.username}/follow`);
    await as(bob).post(`/v1/users/${alice.username}/follow`);
    expect(await counts(alice)).toEqual({ followers: 1, following: 1 });

    expect((await as(alice).post(`/v1/users/${bob.username}/block`)).statusCode).toBe(204);
    expect((await as(alice).post(`/v1/users/${bob.username}/block`)).statusCode).toBe(204); // idempotent
    expect(await counts(alice)).toEqual({ followers: 0, following: 0 });
    expect(await counts(bob)).toEqual({ followers: 0, following: 0 });

    // The blocked user cannot see or follow the blocker.
    expect((await as(bob).get(`/v1/users/${alice.username}`)).statusCode).toBe(404);
    expect((await as(bob).post(`/v1/users/${alice.username}/follow`)).statusCode).toBe(404);
    // The blocker sees a closed profile and must unblock before following.
    const seen = (await as(alice).get(`/v1/users/${bob.username}`)).json<Profile>();
    expect(seen).toMatchObject({
      bio: null,
      relationship: { blocking: true },
      access: { details: false },
    });
    expect((await as(alice).post(`/v1/users/${bob.username}/follow`)).json().error.code).toBe(
      'blocked',
    );

    const blocks = (await as(alice).get('/v1/me/blocks')).json<Page<UserSummary>>();
    expect(blocks.items.map((u) => u.username)).toEqual([bob.username]);

    expect((await as(alice).del(`/v1/users/${bob.username}/block`)).statusCode).toBe(204);
    expect((await as(bob).get(`/v1/users/${alice.username}`)).statusCode).toBe(200);
    expect((await as(alice).post(`/v1/users/${bob.username}/follow`)).json()).toEqual({
      status: 'accepted',
    });
  });

  it('hides blocked users from follower lists', async () => {
    const [star, fan, blocker] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await as(fan).post(`/v1/users/${star.username}/follow`);
    await as(blocker).post(`/v1/users/${star.username}/follow`);
    await as(blocker).post(`/v1/users/${fan.username}/block`);
    const list = (await as(blocker).get(`/v1/users/${star.username}/followers`)).json<
      Page<UserSummary>
    >();
    expect(list.items.map((u) => u.username)).toEqual([blocker.username]);
  });

  it('cannot block or mute yourself', async () => {
    const alice = await signup(ctx().app);
    expect((await as(alice).post(`/v1/users/${alice.username}/block`)).statusCode).toBe(400);
    expect((await as(alice).post(`/v1/users/${alice.username}/mute`)).statusCode).toBe(400);
  });
});

describe('muting', () => {
  it('is private to the muter and does not change follows', async () => {
    const [alice, bob] = [await signup(ctx().app), await signup(ctx().app)];
    await as(alice).post(`/v1/users/${bob.username}/follow`);
    expect((await as(alice).post(`/v1/users/${bob.username}/mute`)).statusCode).toBe(204);
    expect(
      (await as(alice).get(`/v1/users/${bob.username}`)).json<Profile>().relationship,
    ).toMatchObject({
      muting: true,
      following: 'accepted',
    });
    // Bob cannot tell.
    expect(
      (await as(bob).get(`/v1/users/${alice.username}`)).json<Profile>().relationship,
    ).toMatchObject({
      muting: false,
      followedBy: true,
    });
    expect((await as(alice).get('/v1/me/mutes')).json().items).toHaveLength(1);
    await as(alice).del(`/v1/users/${bob.username}/mute`);
    expect((await as(alice).get('/v1/me/mutes')).json().items).toHaveLength(0);
  });
});

describe('privacy matrix', () => {
  it('private accounts show their profile to approved followers only', async () => {
    const owner = await signup(ctx().app);
    await as(owner).patch('/v1/me/profile', { bio: 'Only for followers' });
    await makePrivate(owner);
    const [follower, stranger] = [await signup(ctx().app), await signup(ctx().app)];
    await as(follower).post(`/v1/users/${owner.username}/follow`);
    const bioFor = async (viewer: SignedUpUser | null) =>
      (await as(viewer).get(`/v1/users/${owner.username}`)).json<Profile>().bio;
    expect(await bioFor(null)).toBeNull();
    expect(await bioFor(follower)).toBeNull(); // still pending
    await as(owner).post(`/v1/me/follow-requests/${follower.id}`);
    expect(await bioFor(follower)).toBe('Only for followers');
    expect(await bioFor(stranger)).toBeNull();
    expect((await as(stranger).get(`/v1/users/${owner.username}/favourites`)).statusCode).toBe(404);
    // The account still exists for everyone: name and counts are shown so people can ask to follow.
    expect((await as(stranger).get(`/v1/users/${owner.username}`)).json<Profile>()).toMatchObject({
      isPrivate: true,
      counts: { followers: 1 },
    });
  });

  it('applies profile visibility to anonymous, other, follower, self and blocked viewers', async () => {
    const owner = await signup(ctx().app);
    await as(owner).patch('/v1/me/profile', { bio: 'Secret bio' });
    await as(owner).patch('/v1/me/settings', { profileVisibility: 'followers' });
    const [follower, stranger, blocked] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await as(follower).post(`/v1/users/${owner.username}/follow`);
    await as(owner).post(`/v1/users/${blocked.username}/block`);

    const view = async (viewer: SignedUpUser | null) => {
      const res = await as(viewer).get(`/v1/users/${owner.username}`);
      return res.statusCode === 200 ? res.json<Profile>().bio : res.statusCode;
    };
    expect(await view(null)).toBeNull();
    expect(await view(stranger)).toBeNull();
    expect(await view(follower)).toBe('Secret bio');
    expect(await view(owner)).toBe('Secret bio');
    expect(await view(blocked)).toBe(404);

    // Followers lists follow the same rule (hidden = not found).
    expect((await as(stranger).get(`/v1/users/${owner.username}/followers`)).statusCode).toBe(404);
    expect((await as(follower).get(`/v1/users/${owner.username}/followers`)).statusCode).toBe(200);

    await as(owner).patch('/v1/me/settings', { profileVisibility: 'private' });
    expect(await view(follower)).toBeNull();
    expect(await view(owner)).toBe('Secret bio');
  });

  it('never shows deactivated or banned accounts', async () => {
    const user = await signup(ctx().app);
    for (const status of ['deactivated', 'banned']) {
      await sql(`UPDATE users SET status = $2 WHERE id = $1`, [user.id, status]);
      expect((await as(null).get(`/v1/users/${user.username}`)).statusCode).toBe(404);
    }
  });

  it('settings are only readable by their owner', async () => {
    expect((await as(null).get('/v1/me/settings')).statusCode).toBe(401);
    const user = await signup(ctx().app);
    expect((await as(user).get('/v1/me/settings')).json()).toMatchObject({
      profileVisibility: 'public',
      requireFollowApproval: false,
    });
    expect(
      (await as(user).patch('/v1/me/settings', { profileVisibility: 'everyone' })).statusCode,
    ).toBe(400);
  });
});

describe('follower lists', () => {
  it('paginate newest first without duplicates', async () => {
    const star = await signup(ctx().app);
    const fans = [];
    for (let i = 0; i < 7; i++) {
      const fan = await signup(ctx().app);
      await as(fan).post(`/v1/users/${star.username}/follow`);
      fans.push(fan);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<UserSummary> = (
        await as(null).get(
          `/v1/users/${star.username}/followers?limit=3${cursor ? `&cursor=${cursor}` : ''}`,
        )
      ).json();
      seen.push(...page.items.map((u) => u.username));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(fans.map((f) => f.username).reverse());
    const following = (await as(null).get(`/v1/users/${fans[0]!.username}/following`)).json<
      Page<UserSummary>
    >();
    expect(following.items.map((u) => u.username)).toEqual([star.username]);
  });
});

describe('counter integrity', () => {
  it('reconciliation repairs drifted counters', async () => {
    const [alice, bob] = [await signup(ctx().app), await signup(ctx().app)];
    await as(alice).post(`/v1/users/${bob.username}/follow`);
    await sql(`UPDATE user_stats SET followers_count = 99 WHERE user_id = $1`, [bob.id]);
    const fixed = await ctx().app.services.social.reconcileStats();
    expect(fixed).toBeGreaterThanOrEqual(1);
    expect(await counts(bob)).toEqual({ followers: 1, following: 0 });
    expect(await ctx().app.services.social.reconcileStats()).toBe(0);
  });

  it('purging an account releases its follows from other counters', async () => {
    const [leaver, star, fan] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await as(leaver).post(`/v1/users/${star.username}/follow`);
    await as(fan).post(`/v1/users/${leaver.username}/follow`);
    expect(await counts(star)).toEqual({ followers: 1, following: 0 });
    await sql(
      `UPDATE users SET status = 'deactivated', deletion_requested_at = now() - interval '31 days' WHERE id = $1`,
      [leaver.id],
    );
    await ctx().app.services.users.purgeDueAccounts();
    expect(await counts(star)).toEqual({ followers: 0, following: 0 });
    expect(await counts(fan)).toEqual({ followers: 0, following: 0 });
    expect(await ctx().app.services.social.reconcileStats()).toBe(0);
  });
});
