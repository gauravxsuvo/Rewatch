import { describe, expect, it } from 'vitest';
import { TEST_ORIGIN, useTestApp } from './support/app';
import {
  browser,
  latestMail,
  login,
  nextIp,
  sessionCookie,
  signup,
  tokenFromMail,
  uniqueUser,
} from './support/auth';

const ctx = useTestApp();

const sql = (text: string, params: unknown[] = []) => ctx().database.pool.query(text, params);
const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  ctx().app.inject({
    method: 'POST',
    url,
    remoteAddress: nextIp(),
    headers: { origin: TEST_ORIGIN, ...headers },
    payload: payload as Record<string, unknown>,
  });
const meOf = async (cookie: string) =>
  (await ctx().app.inject({ url: '/v1/me', headers: browser(cookie) })).json();

describe('email verification', () => {
  it('verifies with the emailed token, exactly once', async () => {
    const user = await signup(ctx().app);
    const token = await tokenFromMail(ctx(), user.email, '/verify-email');

    expect((await post('/v1/auth/verify-email', { token })).statusCode).toBe(204);
    expect((await meOf(user.cookie)).emailVerified).toBe(true);

    const again = await post('/v1/auth/verify-email', { token });
    expect(again.statusCode).toBe(400);
    expect(again.json().error.code).toBe('invalid_token');
  });

  it('stores only a hash of the emailed token', async () => {
    const user = await signup(ctx().app);
    const token = await tokenFromMail(ctx(), user.email, '/verify-email');
    const { rows } = await sql(
      `SELECT count(*) FILTER (WHERE token_hash = sha256(convert_to($1, 'UTF8')))::int AS hashed,
              count(*) FILTER (WHERE position(convert_to($1, 'UTF8') IN token_hash) > 0)::int AS raw
       FROM auth_tokens WHERE user_id = $2`,
      [token, user.id],
    );
    expect(rows[0]).toEqual({ hashed: 1, raw: 0 });
    const pending = JSON.stringify(ctx().jobs.pending);
    expect(pending).not.toContain(token);
  });

  it('rejects expired and unknown tokens', async () => {
    const user = await signup(ctx().app);
    const token = await tokenFromMail(ctx(), user.email, '/verify-email');
    await sql(
      `UPDATE auth_tokens SET expires_at = now() - interval '1 second' WHERE user_id = $1`,
      [user.id],
    );
    expect((await post('/v1/auth/verify-email', { token })).statusCode).toBe(400);
    expect((await post('/v1/auth/verify-email', { token: 'x'.repeat(43) })).statusCode).toBe(400);
    expect((await meOf(user.cookie)).emailVerified).toBe(false);
  });

  it('resends a verification email (superseding the old link) with a cooldown', async () => {
    const user = await signup(ctx().app);
    const first = await tokenFromMail(ctx(), user.email, '/verify-email');
    await sql(
      `UPDATE auth_tokens SET created_at = now() - interval '2 minutes' WHERE user_id = $1`,
      [user.id],
    );

    const resend = await post('/v1/auth/verify-email/resend', {}, { cookie: user.cookie });
    expect(resend.statusCode).toBe(202);
    const second = await tokenFromMail(ctx(), user.email, '/verify-email');
    expect(second).not.toBe(first);
    expect((await post('/v1/auth/verify-email', { token: first })).statusCode).toBe(400);

    const tooSoon = await post('/v1/auth/verify-email/resend', {}, { cookie: user.cookie });
    expect(tooSoon.statusCode).toBe(429);

    expect((await post('/v1/auth/verify-email', { token: second })).statusCode).toBe(204);
    const done = await post('/v1/auth/verify-email/resend', {}, { cookie: user.cookie });
    expect(done.statusCode).toBe(409);
    expect(done.json().error.code).toBe('already_verified');
  });
});

describe('password reset', () => {
  it('always answers 202, and only emails real accounts', async () => {
    const user = await signup(ctx().app);
    await ctx().jobs.drain();
    const sentBefore = ctx().mail.sent.length;

    const unknown = await post('/v1/auth/password/forgot', { email: 'nobody@example.test' });
    const known = await post('/v1/auth/password/forgot', { email: user.email.toUpperCase() });
    expect(unknown.statusCode).toBe(202);
    expect(known.statusCode).toBe(202);
    expect(unknown.body).toBe(known.body);

    await ctx().jobs.drain();
    expect(
      ctx()
        .mail.sent.slice(sentBefore)
        .map((m) => m.to),
    ).toEqual([user.email]);
  });

  it('does identical request-time work for known and unknown addresses', async () => {
    const user = await signup(ctx().app);
    await ctx().jobs.drain();
    await post('/v1/auth/password/forgot', { email: 'nobody@example.test' });
    await post('/v1/auth/password/forgot', { email: user.email });
    const kinds = ctx().jobs.pending.map((job) => (job.data as { kind: string }).kind);
    expect(kinds).toEqual(['password_reset_request', 'password_reset_request']);

    await ctx().jobs.drain();
    const { rows } = await sql(
      `SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'auth.password_reset_requested'`,
      [user.id],
    );
    expect(rows).toHaveLength(1);
  });

  it('resets the password, signs out every session and is single-use', async () => {
    const user = await signup(ctx().app);
    await post('/v1/auth/password/forgot', { email: user.email });
    const token = await tokenFromMail(ctx(), user.email, '/reset-password');
    const newPassword = 'a brand new passphrase';

    const res = await post('/v1/auth/password/reset', { token, password: newPassword });
    expect(res.statusCode).toBe(204);
    expect(
      (await ctx().app.inject({ url: '/v1/me', headers: browser(user.cookie) })).statusCode,
    ).toBe(401);
    expect((await login(ctx().app, user.username, user.password)).statusCode).toBe(401);
    expect((await login(ctx().app, user.username, newPassword)).statusCode).toBe(200);

    const reuse = await post('/v1/auth/password/reset', {
      token,
      password: 'yet another passphrase',
    });
    expect(reuse.statusCode).toBe(400);
    expect(reuse.json().error.code).toBe('invalid_token');
  });

  it('marks the email verified (the link proves inbox control)', async () => {
    const user = await signup(ctx().app);
    await post('/v1/auth/password/forgot', { email: user.email });
    const token = await tokenFromMail(ctx(), user.email, '/reset-password');
    await post('/v1/auth/password/reset', { token, password: 'a brand new passphrase' });
    const { rows } = await sql('SELECT email_verified_at FROM users WHERE id = $1', [user.id]);
    expect(rows[0].email_verified_at).not.toBeNull();
  });

  it('rejects a weak new password without burning the token', async () => {
    const user = await signup(ctx().app);
    await post('/v1/auth/password/forgot', { email: user.email });
    const token = await tokenFromMail(ctx(), user.email, '/reset-password');

    const weak = await post('/v1/auth/password/reset', { token, password: 'password123' });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe('validation_failed');
    expect(
      (await post('/v1/auth/password/reset', { token, password: 'a brand new passphrase' }))
        .statusCode,
    ).toBe(204);
  });

  it('expires reset links after an hour', async () => {
    const user = await signup(ctx().app);
    await post('/v1/auth/password/forgot', { email: user.email });
    const token = await tokenFromMail(ctx(), user.email, '/reset-password');
    const { rows } = await sql(
      `SELECT expires_at - created_at AS ttl FROM auth_tokens WHERE user_id = $1 AND purpose = 'reset_password'`,
      [user.id],
    );
    expect(rows[0].ttl).toMatchObject({ hours: 1 });
    await sql(
      `UPDATE auth_tokens SET expires_at = now() - interval '1 second' WHERE user_id = $1`,
      [user.id],
    );
    expect(
      (await post('/v1/auth/password/reset', { token, password: 'a brand new passphrase' }))
        .statusCode,
    ).toBe(400);
  });

  it('does not email-bomb: repeated requests within a minute send one email', async () => {
    const user = await signup(ctx().app);
    await post('/v1/auth/password/forgot', { email: user.email });
    await ctx().jobs.drain();
    await post('/v1/auth/password/forgot', { email: user.email });
    await ctx().jobs.drain();
    const resets = ctx().mail.sent.filter(
      (m) => m.to === user.email && m.subject.includes('Reset'),
    );
    expect(resets).toHaveLength(1);
  });

  it('never resets a banned account', async () => {
    const user = await signup(ctx().app);
    await post('/v1/auth/password/forgot', { email: user.email });
    const token = await tokenFromMail(ctx(), user.email, '/reset-password');
    await sql(`UPDATE users SET status = 'banned' WHERE id = $1`, [user.id]);
    expect(
      (await post('/v1/auth/password/reset', { token, password: 'a brand new passphrase' }))
        .statusCode,
    ).toBe(400);
  });
});

describe('password change', () => {
  it('requires the current password, keeps this session and signs out the others', async () => {
    const user = await signup(ctx().app);
    const other = sessionCookie(await login(ctx().app, user.username, user.password))!;

    const wrong = await post(
      '/v1/auth/password/change',
      { currentPassword: 'not my password', newPassword: 'a brand new passphrase' },
      { cookie: user.cookie },
    );
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json().error.details.fields[0].path).toBe('body.currentPassword');

    const res = await post(
      '/v1/auth/password/change',
      { currentPassword: user.password, newPassword: 'a brand new passphrase' },
      { cookie: user.cookie },
    );
    expect(res.statusCode).toBe(204);
    expect(
      (await ctx().app.inject({ url: '/v1/me', headers: browser(user.cookie) })).statusCode,
    ).toBe(200);
    expect((await ctx().app.inject({ url: '/v1/me', headers: browser(other) })).statusCode).toBe(
      401,
    );

    await ctx().jobs.drain();
    expect(latestMail(ctx().mail, user.email).subject).toMatch(/password was changed/i);
  });

  it('rejects a weak new password', async () => {
    const user = await signup(ctx().app);
    const res = await post(
      '/v1/auth/password/change',
      { currentPassword: user.password, newPassword: `${user.username}12345` },
      { cookie: user.cookie },
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.fields[0].path).toBe('body.newPassword');
  });

  it('throttles repeated wrong current passwords (stolen session brute force)', async () => {
    const user = await signup(ctx().app);
    const attempt = (currentPassword: string) =>
      post(
        '/v1/auth/password/change',
        { currentPassword, newPassword: 'a brand new passphrase' },
        { cookie: user.cookie },
      );
    for (let i = 0; i < 5; i++) expect((await attempt(`guess number ${i}`)).statusCode).toBe(403);
    expect((await attempt(user.password)).statusCode).toBe(429);
  });
});

describe('email change', () => {
  it('confirms via the new address, then notifies the old one', async () => {
    const user = await signup(ctx().app);
    const newEmail = uniqueUser('moved').email;

    const res = await post(
      '/v1/auth/email/change',
      { newEmail, password: user.password },
      { cookie: user.cookie },
    );
    expect(res.statusCode).toBe(202);
    expect((await meOf(user.cookie)).email).toBe(user.email);

    const token = await tokenFromMail(ctx(), newEmail, '/confirm-email');
    expect((await post('/v1/auth/email/confirm', { token })).statusCode).toBe(204);

    const me = await meOf(user.cookie);
    expect(me).toMatchObject({ email: newEmail, emailVerified: true });
    await ctx().jobs.drain();
    const notice = latestMail(ctx().mail, user.email);
    expect(notice.subject).toMatch(/email was changed/i);
    expect(notice.text).not.toContain(newEmail);
  });

  it('requires the password and refuses taken or identical addresses', async () => {
    const user = await signup(ctx().app);
    const other = await signup(ctx().app);
    const change = (body: unknown) => post('/v1/auth/email/change', body, { cookie: user.cookie });

    expect(
      (await change({ newEmail: 'fresh@example.test', password: 'wrong password' })).statusCode,
    ).toBe(403);
    const taken = await change({ newEmail: other.email.toUpperCase(), password: user.password });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error.code).toBe('email_taken');
    expect((await change({ newEmail: user.email, password: user.password })).statusCode).toBe(400);
  });

  it('invalidates links that were sent to the old address', async () => {
    const user = await signup(ctx().app);
    const verifyToken = await tokenFromMail(ctx(), user.email, '/verify-email');
    await post('/v1/auth/password/forgot', { email: user.email });
    const resetToken = await tokenFromMail(ctx(), user.email, '/reset-password');

    const newEmail = uniqueUser('moved').email;
    await post(
      '/v1/auth/email/change',
      { newEmail, password: user.password },
      { cookie: user.cookie },
    );
    await post('/v1/auth/email/confirm', {
      token: await tokenFromMail(ctx(), newEmail, '/confirm-email'),
    });

    expect((await post('/v1/auth/verify-email', { token: verifyToken })).statusCode).toBe(400);
    expect(
      (
        await post('/v1/auth/password/reset', {
          token: resetToken,
          password: 'a brand new passphrase',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('fails cleanly if the address was claimed before confirmation', async () => {
    const user = await signup(ctx().app);
    const contested = uniqueUser('contested');
    await post(
      '/v1/auth/email/change',
      { newEmail: contested.email, password: user.password },
      { cookie: user.cookie },
    );
    const token = await tokenFromMail(ctx(), contested.email, '/confirm-email');
    await signup(ctx().app, contested);

    const res = await post('/v1/auth/email/confirm', { token });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('email_taken');
    expect((await meOf(user.cookie)).email).toBe(user.email);
  });
});
