import { hash } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';
import { requireAuth, viewerOf } from '../src/plugins/auth';
import { useTestApp } from './support/app';
import { bearer, browser, login, nextIp, sessionCookie, signup } from './support/auth';

const ctx = useTestApp({
  configure: (v1) => {
    // Test-only routes exercising the guards later phases will use.
    v1.post('/test/write', { preHandler: requireAuth({ write: true }) }, async (request) => ({
      ok: viewerOf(request).userId,
    }));
    v1.get('/test/verified', { preHandler: requireAuth({ verified: true }) }, async () => ({
      ok: true,
    }));
    v1.get('/test/moderation', { preHandler: requireAuth({ role: 'moderator' }) }, async () => ({
      ok: true,
    }));
  },
});

const sql = (text: string, params: unknown[] = []) => ctx().database.pool.query(text, params);

describe('POST /v1/auth/login', () => {
  it('signs in by username or email, case-insensitively', async () => {
    const user = await signup(ctx().app);
    for (const identifier of [
      user.username,
      user.username.toUpperCase(),
      user.email.toUpperCase(),
    ]) {
      const res = await login(ctx().app, identifier, user.password);
      expect(res.statusCode, identifier).toBe(200);
      expect(res.json().user.id).toBe(user.id);
      expect(sessionCookie(res)).toBeDefined();
    }
  });

  it('issues a new session (no fixation) on every login', async () => {
    const user = await signup(ctx().app);
    const a = sessionCookie(await login(ctx().app, user.username, user.password));
    const b = sessionCookie(await login(ctx().app, user.username, user.password));
    expect(a).not.toBe(b);
    expect(a).not.toBe(user.cookie);
  });

  it('gives the same answer for a wrong password and an unknown account', async () => {
    const user = await signup(ctx().app);
    const wrong = await login(ctx().app, user.username, 'not the right password');
    const unknown = await login(ctx().app, 'nobody_here_at_all', 'whatever password');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    const strip = (body: { error: { requestId?: string } }) => ({
      ...body.error,
      requestId: undefined,
    });
    expect(strip(wrong.json())).toEqual(strip(unknown.json()));
    expect(wrong.json().error.code).toBe('invalid_credentials');
  });

  it('supports native clients with bearer tokens', async () => {
    const user = await signup(ctx().app);
    const res = await login(ctx().app, user.username, user.password, { client: 'native' });
    expect(res.statusCode).toBe(200);
    expect(res.cookies).toHaveLength(0);
    const me = await ctx().app.inject({ url: '/v1/me', headers: bearer(res.json().token) });
    expect(me.statusCode).toBe(200);
  });

  it('upgrades password hashes made with outdated parameters', async () => {
    const user = await signup(ctx().app);
    const weak = await hash(user.password, { memoryCost: 8192, timeCost: 1, parallelism: 1 });
    await sql('UPDATE password_credentials SET password_hash = $1 WHERE user_id = $2', [
      weak,
      user.id,
    ]);
    expect((await login(ctx().app, user.username, user.password)).statusCode).toBe(200);
    const { rows } = await sql(
      'SELECT password_hash FROM password_credentials WHERE user_id = $1',
      [user.id],
    );
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });
});

describe('brute-force throttling', () => {
  it('blocks an identifier from one IP after 5 failures, even with the right password', async () => {
    const user = await signup(ctx().app);
    const ip = nextIp();
    for (let i = 0; i < 5; i++) {
      expect(
        (await login(ctx().app, user.username, `wrong-${i}-password`, { ip })).statusCode,
      ).toBe(401);
    }
    const blocked = await login(ctx().app, user.username, user.password, { ip });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('rate_limited');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(30);

    // The account owner on another network is unaffected.
    expect((await login(ctx().app, user.username, user.password)).statusCode).toBe(200);
  });

  it('throttles unknown accounts exactly like real ones (no enumeration)', async () => {
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push(
        (await login(ctx().app, 'ghost_account', `guess-${i}-password`, { ip })).statusCode,
      );
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('doubles the block on continued failures', async () => {
    const user = await signup(ctx().app);
    const ip = nextIp();
    for (let i = 0; i < 5; i++) await login(ctx().app, user.username, 'wrong password!!', { ip });
    // Let the first 30 s block lapse, then fail again.
    await sql(`UPDATE auth_throttle SET blocked_until = now() - interval '1 second'`);
    await login(ctx().app, user.username, 'wrong password!!', { ip });
    const res = await login(ctx().app, user.username, user.password, { ip });
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(30);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
  });

  it('blocks distributed guessing against one identifier across many IPs', async () => {
    const user = await signup(ctx().app);
    for (let i = 0; i < 20; i++) {
      await login(ctx().app, user.email, `distributed-${i}-guess`, { ip: nextIp() });
    }
    const res = await login(ctx().app, user.email, user.password, { ip: nextIp() });
    expect(res.statusCode).toBe(429);
  });

  it('clears the per-IP counter after a successful login', async () => {
    const user = await signup(ctx().app);
    const ip = nextIp();
    for (let i = 0; i < 4; i++) await login(ctx().app, user.username, 'wrong password!!', { ip });
    expect((await login(ctx().app, user.username, user.password, { ip })).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) {
      expect((await login(ctx().app, user.username, 'wrong password!!', { ip })).statusCode).toBe(
        401,
      );
    }
  });

  it('applies a per-IP request limit to the login route', async () => {
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await login(ctx().app, `spray_${i}`, 'whatever password', { ip })).statusCode);
    }
    expect(statuses[10]).toBe(429);
  });
});

describe('account status enforcement', () => {
  it('refuses banned accounts at login and kills their existing sessions', async () => {
    const user = await signup(ctx().app);
    await sql(`UPDATE users SET status = 'banned' WHERE id = $1`, [user.id]);

    const res = await login(ctx().app, user.username, user.password);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('account_banned');

    const me = await ctx().app.inject({ url: '/v1/me', headers: browser(user.cookie) });
    expect(me.statusCode).toBe(401);
  });

  it('banned status is only revealed after a correct password', async () => {
    const user = await signup(ctx().app);
    await sql(`UPDATE users SET status = 'banned' WHERE id = $1`, [user.id]);
    const res = await login(ctx().app, user.username, 'wrong password!!');
    expect(res.statusCode).toBe(401);
  });

  it('lets suspended users sign in and read but not write', async () => {
    const user = await signup(ctx().app);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '3 days' WHERE id = $1`,
      [user.id],
    );
    const res = await login(ctx().app, user.username, user.password);
    expect(res.statusCode).toBe(200);
    expect(res.json().user.status).toBe('suspended');
    expect(res.json().user.suspendedUntil).not.toBeNull();
    const cookie = sessionCookie(res)!;

    expect((await ctx().app.inject({ url: '/v1/me', headers: browser(cookie) })).statusCode).toBe(
      200,
    );
    const write = await ctx().app.inject({
      method: 'POST',
      url: '/v1/test/write',
      headers: browser(cookie),
    });
    expect(write.statusCode).toBe(403);
    expect(write.json().error.code).toBe('account_suspended');
  });

  it('treats an elapsed suspension as active', async () => {
    const user = await signup(ctx().app);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() - interval '1 minute' WHERE id = $1`,
      [user.id],
    );
    const write = await ctx().app.inject({
      method: 'POST',
      url: '/v1/test/write',
      headers: browser(user.cookie),
    });
    expect(write.statusCode).toBe(200);
  });

  it('enforces email verification and role guards', async () => {
    const user = await signup(ctx().app);
    const verified = await ctx().app.inject({
      url: '/v1/test/verified',
      headers: browser(user.cookie),
    });
    expect(verified.statusCode).toBe(403);
    expect(verified.json().error.code).toBe('email_unverified');

    const moderation = await ctx().app.inject({
      url: '/v1/test/moderation',
      headers: browser(user.cookie),
    });
    expect(moderation.statusCode).toBe(403);
    expect(moderation.json().error.code).toBe('forbidden');

    await sql(`UPDATE users SET role = 'admin', email_verified_at = now() WHERE id = $1`, [
      user.id,
    ]);
    expect(
      (await ctx().app.inject({ url: '/v1/test/verified', headers: browser(user.cookie) }))
        .statusCode,
    ).toBe(200);
    expect(
      (await ctx().app.inject({ url: '/v1/test/moderation', headers: browser(user.cookie) }))
        .statusCode,
    ).toBe(200);
  });

  it('rejects unauthenticated requests to guarded routes', async () => {
    const res = await ctx().app.inject({ url: '/v1/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthenticated');
  });
});
