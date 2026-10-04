import type { Me, MediaStats, Notification, Page, Profile } from '@rewatch/contracts';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { browser, latestMail, login, type SignedUpUser } from './support/auth';
import { moderationFor } from './support/moderation';

const ctx = useTestApp();
const m = moderationFor(ctx);
const { as, sql } = m;

const MISSING = '00000000-0000-7000-8000-000000000000';

type ModNotice = Extract<Notification, { type: 'moderation' }>;

const meOf = async (user: SignedUpUser) => {
  const res = await as(user).get('/v1/me');
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Me>();
};

const suspend = (mod: SignedUpUser, target: SignedUpUser, days = 3, extra = {}) =>
  m.act(mod, {
    action: 'suspend',
    entityType: 'user',
    entityId: target.id,
    message: 'Take a break.',
    until: m.days(days),
    ...extra,
  });
const ban = (admin: SignedUpUser, target: SignedUpUser, extra = {}) =>
  m.act(admin, {
    action: 'ban',
    entityType: 'user',
    entityId: target.id,
    message: 'Repeated abuse.',
    ...extra,
  });

const suspendRaw = (mod: SignedUpUser, target: SignedUpUser, days: number) =>
  m.actRaw(mod, {
    action: 'suspend',
    entityType: 'user',
    entityId: target.id,
    message: 'Take a break.',
    until: m.days(days),
  });

const userRow = async (id: string) =>
  (
    await sql<{
      status: string;
      suspended_until: string | null;
      deletion_requested_at: string | null;
      role: string;
    }>(`SELECT status, suspended_until, deletion_requested_at, role FROM users WHERE id = $1`, [id])
  )[0]!;

describe('a warning', () => {
  it('changes nothing about the account, tells the person with the moderator’s words, and emails them', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    await m.reportOk(bob!, 'user', ann!.id, 'harassment');
    const done = await m.act(mod, {
      action: 'warn',
      entityType: 'user',
      entityId: ann!.id,
      category: 'harassment',
      message: 'Please stop replying to people who ask you to.',
      note: 'Second complaint this week.',
    });
    expect(done).toMatchObject({ action: 'warn', resolvedReports: 1, target: { id: ann!.id } });
    expect(await userRow(ann!.id)).toMatchObject({ status: 'active', suspended_until: null });

    const [notice] = await m.items(ann!);
    expect(notice).toMatchObject({
      type: 'moderation',
      action: 'warn',
      category: 'harassment',
      message: 'Please stop replying to people who ask you to.',
      subject: null,
      until: null,
    });
    // The internal note is for moderators.
    expect(JSON.stringify(await m.items(ann!))).not.toContain('Second complaint');

    await ctx().jobs.drain();
    const mail = latestMail(ctx().mail, ann!.email);
    expect(mail.subject).toMatch(/warning/i);
    expect(mail.text).toContain('Please stop replying to people who ask you to.');
    expect(mail.text).not.toContain('Second complaint');
    // The reporter is told nothing.
    expect(await m.items(bob!)).toEqual([]);
    expect(
      ctx().mail.sent.filter(
        (message) =>
          message.to === bob!.email && /warning|suspend|ban|moderat/i.test(message.subject),
      ),
    ).toEqual([]);
  });

  it('is for people of lower rank, and never for yourself', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff('moderator');
    const other = await m.staff('moderator');
    const admin = await m.staff('admin');
    const body = (target: SignedUpUser) => ({
      action: 'warn',
      entityType: 'user',
      entityId: target.id,
      message: 'Careful.',
    });
    expect((await m.actRaw(mod, body(other))).statusCode).toBe(403);
    expect((await m.actRaw(mod, body(admin))).statusCode).toBe(403);
    expect((await m.actRaw(mod, body(mod))).statusCode).toBe(403);
    expect((await m.actRaw(admin, body(admin))).statusCode).toBe(403);
    expect((await m.actRaw(admin, body(other))).statusCode).toBe(200);
    expect((await m.actRaw(mod, body(ann!))).statusCode).toBe(200);
    expect((await m.actRaw(mod, { ...body(ann!), entityId: MISSING })).statusCode).toBe(404);
  });
});

describe('a suspension', () => {
  it('lets a person read and nothing else: no writes, but blocking, notifications and signing out still work', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(bob!);
    const film = await m.works.film();
    await suspend(mod, ann!, 3);
    expect(await meOf(ann!)).toMatchObject({ status: 'suspended' });

    // Reads work.
    expect((await as(ann!).get(`/v1/reviews/${review.id}`)).statusCode).toBe(200);
    expect((await as(ann!).get('/v1/feed')).statusCode).toBe(200);
    expect((await as(ann!).get('/v1/notifications')).statusCode).toBe(200);

    // Writes do not.
    const writes = [
      as(ann!).post('/v1/reviews', { mediaId: film, body: 'Hello' }),
      as(ann!).post('/v1/lists', { title: 'A list' }),
      as(ann!).post(`/v1/reviews/${review.id}/comments`, { body: 'Hi' }),
      as(ann!).post(`/v1/reviews/${review.id}/like`),
      as(ann!).post(`/v1/users/${bob!.username}/follow`),
      as(ann!).put(`/v1/me/media/${film}`, { rating: 80 }),
      as(ann!).patch('/v1/me/profile', { bio: 'New bio' }),
      as(ann!).patch('/v1/me/settings', { profileVisibility: 'private' }),
      m.report(ann!, { entityType: 'review', entityId: review.id, reason: 'spam' }),
    ];
    for (const res of await Promise.all(writes)) {
      expect(res.statusCode, res.body).toBe(403);
      expect(res.json().error.code).toBe('account_suspended');
    }

    // What they may still do to protect themselves and keep up.
    expect((await as(ann!).post(`/v1/users/${bob!.username}/block`)).statusCode).toBe(204);
    expect((await as(ann!).post(`/v1/users/${bob!.username}/mute`)).statusCode).toBe(204);
    expect((await m.markRead(ann!, { all: true })).statusCode).toBe(200);
    expect((await as(ann!).post('/v1/auth/logout')).statusCode).toBe(204);
  });

  it('keeps a person’s existing things where they were', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await suspend(mod, ann!, 3);
    expect((await as(bob!).get(`/v1/reviews/${review.id}`)).statusCode).toBe(200);
    expect((await as(bob!).get(`/v1/users/${ann!.username}`)).statusCode).toBe(200);
  });

  it('tells them why and until when: in the app, in a notice, and by email', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const until = m.days(5);
    await suspend(mod, ann!, 5, {
      until,
      category: 'harassment',
      message: 'Cool off for five days.',
    });

    const mine = await m.mine(ann!);
    expect(mine.suspension).toMatchObject({
      category: 'harassment',
      message: 'Cool off for five days.',
    });
    expect(Math.abs(Date.parse(mine.suspension!.until) - Date.parse(until))).toBeLessThan(1000);
    expect((await meOf(ann!)).suspendedUntil).toBe(mine.suspension!.until);

    const [notice] = (await m.items(ann!)) as ModNotice[];
    expect(notice).toMatchObject({
      action: 'suspend',
      message: 'Cool off for five days.',
      subject: null,
    });
    expect(Math.abs(Date.parse(notice!.until!) - Date.parse(until))).toBeLessThan(1000);

    await ctx().jobs.drain();
    const mail = latestMail(ctx().mail, ann!.email);
    expect(mail.subject).toMatch(/suspended/i);
    expect(mail.text).toContain('Cool off for five days.');
    expect(mail.text).toMatch(/until/);
  });

  it('is for a future moment, a year at most, never a banned person', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const past = await m.actRaw(mod, {
      action: 'suspend',
      entityType: 'user',
      entityId: ann!.id,
      message: 'x',
      until: m.days(-1),
    });
    expect(past.statusCode).toBe(400);
    expect(past.json().error.details.fields[0].path).toBe('body.until');
    expect((await suspendRaw(mod, ann!, 366)).statusCode).toBe(400);
    expect((await suspendRaw(mod, ann!, 364)).statusCode).toBe(200);
    expect(
      (
        await m.actRaw(mod, {
          action: 'suspend',
          entityType: 'user',
          entityId: ann!.id,
          message: 'x',
          until: 'tomorrow',
        })
      ).statusCode,
    ).toBe(400);

    const admin = await m.staff('admin');
    await ban(admin, bob!);
    const res = await suspendRaw(mod, bob!, 3);
    expect(res.statusCode).toBe(409);
    expect(await userRow(bob!.id)).toMatchObject({ status: 'banned', suspended_until: null });
  });

  it('can be extended or shortened by deciding again', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    await suspend(mod, ann!, 10);
    await suspend(mod, ann!, 2, { message: 'Shortened.' });
    const row = await userRow(ann!.id);
    expect(Date.parse(row.suspended_until!) - Date.now()).toBeLessThan(3 * 86_400_000);
    expect((await m.mine(ann!)).suspension!.message).toBe('Shortened.');
  });

  it('ends with an unsuspend, and then the person can write again; there must be one to end', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const film = await m.works.film();
    expect(
      (await m.actRaw(mod, { action: 'unsuspend', entityType: 'user', entityId: ann!.id }))
        .statusCode,
    ).toBe(409);
    await suspend(mod, ann!, 3);
    expect((await as(ann!).post('/v1/reviews', { mediaId: film, body: 'No' })).statusCode).toBe(
      403,
    );
    await m.act(mod, { action: 'unsuspend', entityType: 'user', entityId: ann!.id });
    expect((await as(ann!).post('/v1/reviews', { mediaId: film, body: 'Yes' })).statusCode).toBe(
      201,
    );
    expect(await userRow(ann!.id)).toMatchObject({ status: 'active', suspended_until: null });
    expect((await m.mine(ann!)).suspension).toBeNull();
    const [notice] = (await m.items(ann!)) as ModNotice[];
    expect(notice).toMatchObject({ action: 'unsuspend' });
    await ctx().jobs.drain();
    expect(latestMail(ctx().mail, ann!.email).subject).toMatch(/suspension has ended/i);
  });

  it('ends by itself: a suspension that has run out counts as nothing', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const film = await m.works.film();
    await suspend(mod, ann!, 3);
    await sql(`UPDATE users SET suspended_until = now() - interval '1 minute' WHERE id = $1`, [
      ann!.id,
    ]);
    expect((await as(ann!).post('/v1/reviews', { mediaId: film, body: 'Back' })).statusCode).toBe(
      201,
    );
    expect(await meOf(ann!)).toMatchObject({ status: 'active', suspendedUntil: null });
    expect((await m.mine(ann!)).suspension).toBeNull();
    // There is nothing left to lift.
    expect(
      (await m.actRaw(mod, { action: 'unsuspend', entityType: 'user', entityId: ann!.id }))
        .statusCode,
    ).toBe(409);
    // And the moderators’ view agrees.
    const detail = (await as(mod).get(`/v1/admin/users/${ann!.id}`)).json<{
      user: { status: string };
    }>();
    expect(detail.user.status).toBe('active');
  });

  it('cannot be escaped by deactivating: coming back restores it', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    await suspend(mod, ann!, 3);
    expect((await as(ann!).post('/v1/me/deactivate', { password: ann!.password })).statusCode).toBe(
      204,
    );
    // A moderator can still decide about the hidden account.
    await suspend(mod, ann!, 4, { message: 'Still suspended.' });
    expect(await userRow(ann!.id)).toMatchObject({ status: 'deactivated' });
    expect((await userRow(ann!.id)).suspended_until).not.toBeNull();

    const back = await login(ctx().app, ann!.username, ann!.password);
    expect(back.statusCode).toBe(200);
    const cookie = back.cookies.find((c) => c.name === 'rewatch_session')!;
    const res = await ctx().app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: browser(`${cookie.name}=${cookie.value}`),
    });
    expect(res.json<Me>().status).toBe('suspended');
  });

  it('is for people of lower rank only', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff('moderator');
    const other = await m.staff('moderator');
    const admin = await m.staff('admin');
    const otherAdmin = await m.staff('admin');
    expect((await suspendRaw(mod, other, 2)).statusCode).toBe(403);
    expect((await suspendRaw(mod, admin, 2)).statusCode).toBe(403);
    expect((await suspendRaw(mod, mod, 2)).statusCode).toBe(403);
    expect((await suspendRaw(admin, otherAdmin, 2)).statusCode).toBe(403);
    expect((await suspendRaw(admin, other, 2)).statusCode).toBe(200);
    expect((await suspendRaw(mod, ann!, 2)).statusCode).toBe(200);
    expect(await userRow(admin.id)).toMatchObject({ status: 'active' });
  });
});

describe('a ban', () => {
  it('is for admins; moderators are refused', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff('moderator');
    const admin = await m.staff('admin');
    const otherAdmin = await m.staff('admin');
    const body = (target: SignedUpUser, action = 'ban') => ({
      action,
      entityType: 'user',
      entityId: target.id,
      message: 'x',
    });
    expect((await m.actRaw(mod, body(ann!))).statusCode).toBe(403);
    expect((await m.actRaw(mod, body(ann!, 'unban'))).statusCode).toBe(403);
    expect(await userRow(ann!.id)).toMatchObject({ status: 'active' });
    expect((await m.actRaw(admin, body(otherAdmin))).statusCode).toBe(403);
    expect((await m.actRaw(admin, body(admin))).statusCode).toBe(403);
    expect((await m.actRaw(admin, body(mod))).statusCode).toBe(200);
    expect((await m.actRaw(admin, body(ann!))).statusCode).toBe(200);
  });

  it('ends every session at once, refuses sign-in, and removes the person from everyone’s sight', async () => {
    const [ann, bob] = await m.users(2);
    const admin = await m.staff('admin');
    await m.follow(bob!, ann!);
    const review = await m.review(ann!);
    const list = await m.makeList(ann!);
    expect((await as(ann!).get('/v1/me')).statusCode).toBe(200);

    await ban(admin, ann!);
    expect((await as(ann!).get('/v1/me')).statusCode).toBe(401);
    const attempt = await login(ctx().app, ann!.username, ann!.password);
    expect(attempt.statusCode).toBe(403);
    expect(attempt.json().error.code).toBe('account_banned');

    expect((await as(bob!).get(`/v1/users/${ann!.username}`)).statusCode).toBe(404);
    expect((await as(bob!).get(`/v1/reviews/${review.id}`)).statusCode).toBe(404);
    expect((await as(bob!).get(`/v1/lists/${list.id}`)).statusCode).toBe(404);
    expect((await as(bob!).get('/v1/feed')).body).not.toContain(review.id);
    expect(await userRow(ann!.id)).toMatchObject({ status: 'banned', suspended_until: null });
    const sessions = await sql(`SELECT 1 FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`, [
      ann!.id,
    ]);
    expect(sessions).toEqual([]);
  });

  it('takes the person’s ratings out of every work’s numbers, and an unban puts them back', async () => {
    const [ann, bob] = await m.users(2);
    const admin = await m.staff('admin');
    const film = await m.works.film();
    expect((await as(ann!).put(`/v1/me/media/${film}`, { rating: 100 })).statusCode).toBe(200);
    expect((await as(bob!).put(`/v1/me/media/${film}`, { rating: 50 })).statusCode).toBe(200);
    const stats = async () => (await as(null).get(`/v1/media/${film}/stats`)).json<MediaStats>();
    expect(await stats()).toMatchObject({ ratingCount: 2, ratingAverage: 3.75 });

    await ban(admin, ann!);
    expect(await stats()).toMatchObject({ ratingCount: 1, ratingAverage: 2.5 });
    // The nightly repair agrees with what the ban did.
    await ctx().app.services.tracking.reconcile();
    expect(await stats()).toMatchObject({ ratingCount: 1, ratingAverage: 2.5 });

    await m.act(admin, { action: 'unban', entityType: 'user', entityId: ann!.id });
    expect(await stats()).toMatchObject({ ratingCount: 2, ratingAverage: 3.75 });
    await ctx().app.services.tracking.reconcile();
    expect(await stats()).toMatchObject({ ratingCount: 2, ratingAverage: 3.75 });
  });

  it('cancels a pending deletion: a banned account is kept, not erased', async () => {
    const [ann] = await m.users(1);
    const admin = await m.staff('admin');
    expect((await as(ann!).post('/v1/me/delete', { password: ann!.password })).statusCode).toBe(
      202,
    );
    expect((await userRow(ann!.id)).deletion_requested_at).not.toBeNull();
    await ban(admin, ann!);
    expect(await userRow(ann!.id)).toMatchObject({ status: 'banned', deletion_requested_at: null });
    await sql(`UPDATE users SET created_at = created_at WHERE id = $1`, [ann!.id]);
    await ctx().app.services.users.purgeDueAccounts();
    expect(await sql(`SELECT 1 FROM users WHERE id = $1`, [ann!.id])).toHaveLength(1);
  });

  it('emails the banned person why — the one message they can still receive', async () => {
    const [ann] = await m.users(1);
    const admin = await m.staff('admin');
    await ban(admin, ann!, { message: 'Posting threats.' });
    await ctx().jobs.drain();
    const mail = latestMail(ctx().mail, ann!.email);
    expect(mail.subject).toMatch(/banned/i);
    expect(mail.text).toContain('Posting threats.');
  });

  it('cannot be repeated, and an unban needs a ban', async () => {
    const [ann, bob] = await m.users(2);
    const admin = await m.staff('admin');
    await ban(admin, ann!);
    expect(
      (
        await m.actRaw(admin, {
          action: 'ban',
          entityType: 'user',
          entityId: ann!.id,
          message: 'x',
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await m.actRaw(admin, { action: 'unban', entityType: 'user', entityId: bob!.id }))
        .statusCode,
    ).toBe(409);
  });

  it('is lifted by an unban: they can sign in again (a new session) and are visible again', async () => {
    const [ann, bob] = await m.users(2);
    const admin = await m.staff('admin');
    const review = await m.review(ann!);
    await ban(admin, ann!);
    await m.act(admin, {
      action: 'unban',
      entityType: 'user',
      entityId: ann!.id,
      message: 'Welcome back.',
    });
    expect((await as(ann!).get('/v1/me')).statusCode).toBe(401); // the old session stays ended
    const again = await login(ctx().app, ann!.username, ann!.password);
    expect(again.statusCode).toBe(200);
    expect((await as(bob!).get(`/v1/users/${ann!.username}`)).statusCode).toBe(200);
    expect((await as(bob!).get(`/v1/reviews/${review.id}`)).statusCode).toBe(200);
    const [notice] = (await m.items(await relog(ann!))) as ModNotice[];
    expect(notice).toMatchObject({ action: 'unban', message: 'Welcome back.' });
  });
});

/** The person signed in again (their old session ended with the ban). */
async function relog(user: SignedUpUser): Promise<SignedUpUser> {
  const res = await login(ctx().app, user.username, user.password);
  const cookie = res.cookies.find((c) => c.name === 'rewatch_session')!;
  return { ...user, cookie: `${cookie.name}=${cookie.value}` };
}

describe('scrubbing a profile', () => {
  it('clears the free text and both images, tells the person, and keeps the evidence', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    expect(
      (
        await as(ann!).patch('/v1/me/profile', {
          displayName: 'Offensive Name',
          bio: 'Offensive bio',
          pronouns: 'x/y',
          location: 'Nowhere',
          websiteUrl: 'https://example.test/bad',
        })
      ).statusCode,
    ).toBe(200);
    const image = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#336699' },
    })
      .jpeg()
      .toBuffer();
    const put = async (purpose: string) =>
      ctx().app.inject({
        method: 'PUT',
        url: `/v1/me/${purpose}`,
        headers: { ...browser(ann!.cookie), 'content-type': 'image/jpeg' },
        remoteAddress: ann!.ip,
        payload: image,
      });
    expect((await put('avatar')).statusCode).toBe(200);
    expect((await put('banner')).statusCode).toBe(200);
    expect(ctx().storage.objects.size).toBe(2);
    await m.reportOk(bob!, 'user', ann!.id, 'hate');

    const done = await m.act(mod, {
      action: 'scrub',
      entityType: 'user',
      entityId: ann!.id,
      category: 'hate',
      message: 'Your name and bio broke the rules.',
    });
    expect(done.resolvedReports).toBe(1);

    const profile = (await as(bob!).get(`/v1/users/${ann!.username}`)).json<Profile>();
    expect(profile).toMatchObject({
      displayName: null,
      bio: null,
      pronouns: null,
      location: null,
      websiteUrl: null,
      avatarUrl: null,
      bannerUrl: null,
    });
    expect(ctx().storage.objects.size).toBe(0);
    expect(await sql(`SELECT 1 FROM uploads WHERE owner_id = $1`, [ann!.id])).toEqual([]);

    // The person is told where to fix it; the evidence of what was there is kept.
    const [notice] = (await m.items(ann!)) as ModNotice[];
    expect(notice).toMatchObject({
      action: 'scrub',
      subject: { kind: 'user', label: 'your profile', path: '/settings/profile' },
    });
    const detail = await m.caseOf(mod, 'user', ann!.id);
    expect(detail.reports[0]!.snapshot.body).toBe('Offensive bio');
    const [audit] = await sql<{ metadata: { before: Record<string, string> } }>(
      `SELECT metadata FROM audit_log WHERE action = 'moderation.scrub' AND entity_id = $1`,
      [ann!.id],
    );
    expect(audit!.metadata.before).toMatchObject({
      displayName: 'Offensive Name',
      bio: 'Offensive bio',
    });
    // They can write a new one afterwards.
    expect((await as(ann!).patch('/v1/me/profile', { bio: 'A nicer bio' })).statusCode).toBe(200);
  });

  it('works on a person with no profile yet', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    await m.act(mod, {
      action: 'scrub',
      entityType: 'user',
      entityId: ann!.id,
      message: 'Cleaning up.',
    });
    expect((await as(null).get(`/v1/users/${ann!.username}`)).statusCode).toBe(200);
  });
});

describe('notices', () => {
  it('show a person’s moderator notices newest first, and nobody else’s', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    await m.act(mod, { action: 'warn', entityType: 'user', entityId: ann!.id, message: 'One.' });
    await m.act(mod, { action: 'warn', entityType: 'user', entityId: ann!.id, message: 'Two.' });
    const mine = (await as(ann!).get('/v1/notifications')).json<Page<Notification>>()
      .items as ModNotice[];
    expect(mine.map((item) => item.message)).toEqual(['Two.', 'One.']);
    expect(await m.items(bob!)).toEqual([]);
  });
});
