import { TERMS_VERSION } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { TEST_ORIGIN, useTestApp } from './support/app';
import { bearer, browser, latestMail, nextIp, signup, uniqueUser } from './support/auth';

const ctx = useTestApp();

const post = (payload: Record<string, unknown>) =>
  ctx().app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    remoteAddress: nextIp(),
    headers: { origin: TEST_ORIGIN },
    payload: { acceptTerms: true, ...payload },
  });

const fieldErrors = (res: { json: () => { error: { details?: { fields?: unknown[] } } } }) =>
  res.json().error.details?.fields;

describe('POST /v1/auth/signup', () => {
  it('creates the account, signs in with a secure cookie and returns the user', async () => {
    const input = uniqueUser();
    const res = await post(input);
    expect(res.statusCode).toBe(201);

    const body = res.json();
    expect(body.user).toMatchObject({
      username: input.username,
      email: input.email,
      emailVerified: false,
      role: 'user',
      status: 'active',
    });
    expect(body.token).toBeUndefined();

    const cookie = res.cookies.find((c) => c.name === 'rewatch_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const me = await ctx().app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: browser(`rewatch_session=${cookie!.value}`),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().username).toBe(input.username);
  });

  it('never stores the password or session token in plaintext', async () => {
    const user = await signup(ctx().app);
    const { rows } = await ctx().database.pool.query(
      `SELECT pc.password_hash, s.token_hash
       FROM password_credentials pc JOIN sessions s USING (user_id) WHERE pc.user_id = $1`,
      [user.id],
    );
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(rows[0].password_hash).not.toContain(user.password);
    const token = user.cookie.split('=')[1]!;
    expect(Buffer.from(rows[0].token_hash).toString('base64url')).not.toBe(token);
    expect(rows[0].token_hash).toHaveLength(32);
  });

  it('records when the Terms were accepted, and which version', async () => {
    const user = await signup(ctx().app);
    const { rows } = await ctx().database.pool.query(
      `SELECT terms_accepted_at, terms_version, now() - terms_accepted_at AS age FROM users WHERE id = $1`,
      [user.id],
    );
    expect(rows[0].terms_version).toBe(TERMS_VERSION);
    expect(rows[0].terms_accepted_at).toBeInstanceOf(Date);
    expect(rows[0].age.seconds ?? 0).toBeLessThan(60);
  });

  it.each([
    ['missing', undefined],
    ['false', false],
    ['the string "true"', 'true'],
  ])('refuses to create an account unless the Terms are accepted (%s)', async (_label, value) => {
    const input = uniqueUser();
    const res = await post({ ...input, acceptTerms: value });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
    expect(fieldErrors(res)).toEqual([{ path: 'body.acceptTerms', message: expect.any(String) }]);
    // Nothing was created.
    const { rows } = await ctx().database.pool.query(`SELECT 1 FROM users WHERE username = $1`, [
      input.username,
    ]);
    expect(rows).toHaveLength(0);
  });

  it('normalises usernames to lowercase and treats case variants as duplicates', async () => {
    const base = uniqueUser('Case');
    const first = await post({ ...base, username: base.username.toUpperCase() });
    expect(first.statusCode).toBe(201);
    expect(first.json().user.username).toBe(base.username.toLowerCase());

    const dupe = await post({ ...uniqueUser(), username: base.username.toLowerCase() });
    expect(dupe.statusCode).toBe(409);
    expect(dupe.json().error.code).toBe('username_taken');
    expect(fieldErrors(dupe)).toEqual([{ path: 'body.username', message: expect.any(String) }]);
  });

  it('rejects an email already in use, case-insensitively', async () => {
    const existing = await signup(ctx().app);
    const res = await post({ ...uniqueUser(), email: existing.email.toUpperCase() });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('email_taken');
  });

  it('keeps uniqueness under concurrent signups for the same username', async () => {
    const base = uniqueUser('race');
    const results = await Promise.all(
      [0, 1, 2].map((i) => post({ ...base, email: `race${i}_${base.email}` })),
    );
    const statuses = results.map((r) => r.statusCode).sort();
    expect(statuses).toEqual([201, 409, 409]);
    for (const res of results.filter((r) => r.statusCode === 409)) {
      expect(res.json().error.code).toBe('username_taken');
    }
  });

  it.each(['admin', 'settings', 'rewatch', 'support', 'null', '12345', '___'])(
    'rejects reserved username %s',
    async (username) => {
      const res = await post({ ...uniqueUser(), username });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
      expect(fieldErrors(res)).toEqual([{ path: 'body.username', message: expect.any(String) }]);
    },
  );

  it.each([
    ['too short', 'ab'],
    ['too long', 'a'.repeat(31)],
    ['punctuation', 'bad-name'],
    ['spaces', 'two words'],
    ['non-ascii', 'café_lover'],
  ])('rejects invalid username (%s)', async (_label, username) => {
    const res = await post({ ...uniqueUser(), username });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it.each([
    ['too short', 'short1!'],
    ['common', 'password123'],
    ['common with case', 'QWERTYUIOP'],
    ['repetitive', 'aaaaabbbbbaaaaa'],
  ])('rejects weak password (%s)', async (_label, password) => {
    const res = await post({ ...uniqueUser(), password });
    expect(res.statusCode).toBe(400);
    expect(fieldErrors(res)).toEqual([{ path: 'body.password', message: expect.any(String) }]);
  });

  it('rejects a password containing the username', async () => {
    const input = uniqueUser('moviebuff');
    const res = await post({ ...input, password: `${input.username}-2024!` });
    expect(res.statusCode).toBe(400);
    expect(fieldErrors(res)).toEqual([{ path: 'body.password', message: expect.any(String) }]);
  });

  it('rejects malformed emails', async () => {
    const res = await post({ ...uniqueUser(), email: 'not-an-email' });
    expect(res.statusCode).toBe(400);
    expect(fieldErrors(res)).toEqual([{ path: 'body.email', message: expect.any(String) }]);
  });

  it('returns a bearer token instead of a cookie for native clients', async () => {
    const res = await post({ ...uniqueUser(), client: 'native' });
    expect(res.statusCode).toBe(201);
    expect(res.cookies).toHaveLength(0);
    const { token, expiresAt } = res.json();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());

    const me = await ctx().app.inject({ method: 'GET', url: '/v1/me', headers: bearer(token) });
    expect(me.statusCode).toBe(200);
  });

  it('queues the verification email transactionally and records an audit event', async () => {
    const before = ctx().jobs.pending.length;
    const user = await signup(ctx().app);
    expect(ctx().jobs.pending.slice(before)).toEqual([
      { name: 'auth.mail', data: { kind: 'verify_email', userId: user.id } },
    ]);
    await ctx().jobs.drain();
    const message = latestMail(ctx().mail, user.email);
    expect(message.subject).toMatch(/confirm your email/i);
    expect(message.text).toContain(`${ctx().config.publicWebUrl}/verify-email?token=`);

    const { rows } = await ctx().database.pool.query(
      `SELECT action, ip FROM audit_log WHERE entity_id = $1 ORDER BY created_at`,
      [user.id],
    );
    expect(rows).toEqual([{ action: 'auth.signup', ip: user.ip }]);
  });

  it('refuses a signup posted from a foreign origin (login CSRF)', async () => {
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/signup',
      remoteAddress: nextIp(),
      headers: { origin: 'https://evil.example' },
      payload: uniqueUser(),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('csrf_rejected');
  });

  it('is rate limited per IP', async () => {
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await ctx().app.inject({
        method: 'POST',
        url: '/v1/auth/signup',
        remoteAddress: ip,
        payload: { username: 'x', email: 'bad', password: 'short' }, // invalid: no accounts made
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
