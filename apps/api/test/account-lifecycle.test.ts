import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { browser, login, signup } from './support/auth';

const ctx = useTestApp();

const sql = (text: string, params: unknown[] = []) => ctx().database.pool.query(text, params);
const post = (url: string, cookie: string, payload: Record<string, unknown>) =>
  ctx().app.inject({ method: 'POST', url, headers: browser(cookie), payload });

describe('GET /v1/me', () => {
  it('returns the signed-in account and nothing private beyond it', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({ url: '/v1/me', headers: browser(user.cookie) });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(
      [
        'avatarUrl',
        'createdAt',
        'displayName',
        'email',
        'emailVerified',
        'id',
        'role',
        'status',
        'suspendedUntil',
        'username',
      ].sort(),
    );
  });
});

describe('deactivation', () => {
  it('requires the password', async () => {
    const user = await signup(ctx().app);
    const res = await post('/v1/me/deactivate', user.cookie, { password: 'not the password' });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('invalid_credentials');
  });

  it('signs out everywhere, and signing in again reactivates', async () => {
    const user = await signup(ctx().app);
    const res = await post('/v1/me/deactivate', user.cookie, { password: user.password });
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === 'rewatch_session')?.value).toBe('');
    expect(
      (await ctx().app.inject({ url: '/v1/me', headers: browser(user.cookie) })).statusCode,
    ).toBe(401);

    const again = await login(ctx().app, user.username, user.password);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ notice: 'reactivated', user: { status: 'active' } });
  });

  it('cannot be used to escape a suspension', async () => {
    const user = await signup(ctx().app);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '7 days' WHERE id = $1`,
      [user.id],
    );
    expect(
      (await post('/v1/me/deactivate', user.cookie, { password: user.password })).statusCode,
    ).toBe(204);
    const again = await login(ctx().app, user.username, user.password);
    expect(again.json().user.status).toBe('suspended');
  });
});

describe('deletion', () => {
  it('schedules deletion 30 days out and signs out everywhere', async () => {
    const user = await signup(ctx().app);
    const res = await post('/v1/me/delete', user.cookie, { password: user.password });
    expect(res.statusCode).toBe(202);
    const days = (new Date(res.json().purgeAfter).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
    expect(
      (await ctx().app.inject({ url: '/v1/me', headers: browser(user.cookie) })).statusCode,
    ).toBe(401);
    const { rows } = await sql('SELECT status, deletion_requested_at FROM users WHERE id = $1', [
      user.id,
    ]);
    expect(rows[0].status).toBe('deactivated');
    expect(rows[0].deletion_requested_at).not.toBeNull();
  });

  it('is cancelled by signing in during the grace period', async () => {
    const user = await signup(ctx().app);
    await post('/v1/me/delete', user.cookie, { password: user.password });
    const res = await login(ctx().app, user.username, user.password);
    expect(res.json().notice).toBe('deletion_cancelled');
    const { rows } = await sql('SELECT status, deletion_requested_at FROM users WHERE id = $1', [
      user.id,
    ]);
    expect(rows[0]).toEqual({ status: 'active', deletion_requested_at: null });
  });

  it('purges due accounts with their data, keeping only an anonymous record', async () => {
    const due = await signup(ctx().app);
    const notDue = await signup(ctx().app);
    await post('/v1/me/delete', due.cookie, { password: due.password });
    await post('/v1/me/delete', notDue.cookie, { password: notDue.password });
    await sql(`UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`, [
      due.id,
    ]);

    await ctx().jobs.drain();
    await ctx().jobs.send('account.purge', {});
    await ctx().jobs.drain();

    const users = await sql('SELECT id FROM users WHERE id = ANY($1)', [[due.id, notDue.id]]);
    expect(users.rows.map((r) => r.id)).toEqual([notDue.id]);
    for (const table of ['sessions', 'password_credentials', 'auth_tokens']) {
      const { rows } = await sql(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`, [
        due.id,
      ]);
      expect(rows[0].n, table).toBe(0);
    }
    const audit = await sql(
      'SELECT action, actor_id, ip FROM audit_log WHERE entity_id = $1 OR actor_id = $1',
      [due.id],
    );
    expect(audit.rows).toEqual([{ action: 'account.purged', actor_id: null, ip: null }]);

    // The username is free again once purged.
    expect((await signup(ctx().app, { username: due.username })).username).toBe(due.username);
  });
});

describe('scheduled cleanup', () => {
  it('removes dead sessions and spent tokens but keeps live ones', async () => {
    const user = await signup(ctx().app);
    await sql(
      `INSERT INTO sessions (user_id, token_hash, client, expires_at)
       VALUES ($1, sha256('dead'::bytea), 'web', now() - interval '1 day')`,
      [user.id],
    );
    await ctx().jobs.drain();
    await sql(`UPDATE auth_tokens SET consumed_at = now() - interval '2 days' WHERE user_id = $1`, [
      user.id,
    ]);

    await ctx().jobs.send('auth.cleanup', {});
    await ctx().jobs.drain();

    const sessions = await sql('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [
      user.id,
    ]);
    expect(sessions.rows[0].n).toBe(1);
    const tokens = await sql('SELECT count(*)::int AS n FROM auth_tokens WHERE user_id = $1', [
      user.id,
    ]);
    expect(tokens.rows[0].n).toBe(0);
    expect(
      (await ctx().app.inject({ url: '/v1/me', headers: browser(user.cookie) })).statusCode,
    ).toBe(200);
  });
});
