import { describe, expect, it } from 'vitest';
import { TEST_ORIGIN, useTestApp } from './support/app';
import { bearer, browser, login, sessionCookie, signup } from './support/auth';

const ctx = useTestApp();

const sql = (text: string, params: unknown[] = []) => ctx().database.pool.query(text, params);
const me = (headers: Record<string, string>) => ctx().app.inject({ url: '/v1/me', headers });

describe('sessions', () => {
  it('lists active sessions with the current one flagged and coarse device info', async () => {
    const user = await signup(ctx().app);
    await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      remoteAddress: '203.0.113.77',
      headers: {
        origin: TEST_ORIGIN,
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0',
      },
      payload: { identifier: user.username, password: user.password },
    });

    const res = await ctx().app.inject({ url: '/v1/auth/sessions', headers: browser(user.cookie) });
    expect(res.statusCode).toBe(200);
    const { items } = res.json();
    expect(items).toHaveLength(2);
    expect(items.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    expect(items).toContainEqual(
      expect.objectContaining({
        current: false,
        client: 'web',
        deviceLabel: 'Firefox on Windows',
        approximateIp: '203.0.113.x',
      }),
    );
    expect(JSON.stringify(items)).not.toContain('203.0.113.77');
  });

  it('revokes a single session, which is then rejected', async () => {
    const user = await signup(ctx().app);
    const other = sessionCookie(await login(ctx().app, user.username, user.password))!;
    const { items } = (
      await ctx().app.inject({ url: '/v1/auth/sessions', headers: browser(user.cookie) })
    ).json();
    const target = items.find((s: { current: boolean }) => !s.current);

    const res = await ctx().app.inject({
      method: 'DELETE',
      url: `/v1/auth/sessions/${target.id}`,
      headers: browser(user.cookie),
    });
    expect(res.statusCode).toBe(204);
    expect((await me(browser(other))).statusCode).toBe(401);
    expect((await me(browser(user.cookie))).statusCode).toBe(200);
  });

  it("cannot revoke someone else's session (404, not 403)", async () => {
    const alice = await signup(ctx().app);
    const bob = await signup(ctx().app);
    const { items } = (
      await ctx().app.inject({ url: '/v1/auth/sessions', headers: browser(bob.cookie) })
    ).json();
    const res = await ctx().app.inject({
      method: 'DELETE',
      url: `/v1/auth/sessions/${items[0].id}`,
      headers: browser(alice.cookie),
    });
    expect(res.statusCode).toBe(404);
    expect((await me(browser(bob.cookie))).statusCode).toBe(200);
  });

  it('logs out: revokes the session and clears the cookie', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: browser(user.cookie),
    });
    expect(res.statusCode).toBe(204);
    const cleared = res.cookies.find((c) => c.name === 'rewatch_session');
    expect(cleared?.value).toBe('');
    expect((await me(browser(user.cookie))).statusCode).toBe(401);
  });

  it('signs out everywhere except the current session by default', async () => {
    const user = await signup(ctx().app);
    const others = [
      sessionCookie(await login(ctx().app, user.username, user.password))!,
      sessionCookie(await login(ctx().app, user.username, user.password))!,
    ];
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/sessions/revoke-all',
      headers: browser(user.cookie),
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ revoked: 2 });
    for (const cookie of others) expect((await me(browser(cookie))).statusCode).toBe(401);
    expect((await me(browser(user.cookie))).statusCode).toBe(200);
  });

  it('can include the current session when signing out everywhere', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/sessions/revoke-all',
      headers: browser(user.cookie),
      payload: { includeCurrent: true },
    });
    expect(res.json()).toEqual({ revoked: 1 });
    expect((await me(browser(user.cookie))).statusCode).toBe(401);
  });

  it('expires sessions idle longer than the idle timeout', async () => {
    const user = await signup(ctx().app);
    await sql(`UPDATE sessions SET last_used_at = now() - interval '31 days' WHERE user_id = $1`, [
      user.id,
    ]);
    const res = await me(browser(user.cookie));
    expect(res.statusCode).toBe(401);
    // The stale cookie is cleared so the browser stops sending it.
    expect(res.cookies.find((c) => c.name === 'rewatch_session')?.value).toBe('');
  });

  it('slides the idle window on use', async () => {
    const user = await signup(ctx().app);
    await sql(`UPDATE sessions SET last_used_at = now() - interval '29 days' WHERE user_id = $1`, [
      user.id,
    ]);
    expect((await me(browser(user.cookie))).statusCode).toBe(200);
    const { rows } = await sql(
      `SELECT last_used_at > now() - interval '1 minute' AS fresh FROM sessions WHERE user_id = $1`,
      [user.id],
    );
    expect(rows[0].fresh).toBe(true);
  });

  it('expires sessions past their absolute lifetime regardless of activity', async () => {
    const user = await signup(ctx().app);
    await sql(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [
      user.id,
    ]);
    expect((await me(browser(user.cookie))).statusCode).toBe(401);
  });

  it('ignores malformed and unknown tokens', async () => {
    for (const headers of [
      { cookie: 'rewatch_session=garbage' },
      { cookie: `rewatch_session=${'A'.repeat(43)}` },
      bearer('not-a-token'),
      { authorization: 'Basic abc' },
    ]) {
      expect((await me(headers)).statusCode).toBe(401);
    }
  });

  it('caps the number of live sessions per user', async () => {
    const user = await signup(ctx().app);
    await sql(
      `INSERT INTO sessions (user_id, token_hash, client, expires_at)
       SELECT $1, sha256(g::text::bytea), 'web', now() + interval '1 day'
       FROM generate_series(1, 60) g`,
      [user.id],
    );
    expect((await login(ctx().app, user.username, user.password)).statusCode).toBe(200);
    const { rows } = await sql(
      `SELECT count(*)::int AS live FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`,
      [user.id],
    );
    expect(rows[0].live).toBe(50);
  });
});

describe('CSRF protection', () => {
  it('rejects cookie-authenticated mutations without an Origin header', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { cookie: user.cookie },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('csrf_rejected');
    expect((await me(browser(user.cookie))).statusCode).toBe(200);
  });

  it('rejects mutations from a foreign Origin', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/sessions/revoke-all',
      headers: { cookie: user.cookie, origin: 'https://evil.example' },
      payload: { includeCurrent: true },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('csrf_rejected');
    expect((await me(browser(user.cookie))).statusCode).toBe(200);
  });

  it('allows bearer-authenticated mutations without an Origin', async () => {
    const user = await signup(ctx().app);
    const native = await login(ctx().app, user.username, user.password, { client: 'native' });
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: bearer(native.json().token),
    });
    expect(res.statusCode).toBe(204);
  });

  it('allows safe methods without an Origin', async () => {
    const user = await signup(ctx().app);
    expect((await me({ cookie: user.cookie })).statusCode).toBe(200);
  });

  it('only accepts JSON bodies (no text/plain form posts)', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/sessions/revoke-all',
      headers: { ...browser(user.cookie), 'content-type': 'text/plain' },
      payload: '{"includeCurrent":true}',
    });
    expect(res.statusCode).toBe(415);
  });
});
