import { describe, expect, it } from 'vitest';
import { promoteConfiguredAdmins } from '../src/modules/auth/admins';
import { TEST_ORIGIN, useTestApp } from './support/app';
import { browser, nextIp, signup, tokenFromMail, uniqueUser } from './support/auth';

const OWNER = 'owner@example.test';
const ctx = useTestApp({ config: { adminEmails: [OWNER] } });

const sql = (text: string, params: unknown[] = []) => ctx().database.pool.query(text, params);
const roleOf = async (id: string) =>
  (await sql('SELECT role FROM users WHERE id = $1', [id])).rows[0].role as string;
const verify = async (email: string) =>
  ctx().app.inject({
    method: 'POST',
    url: '/v1/auth/verify-email',
    remoteAddress: nextIp(),
    headers: { origin: TEST_ORIGIN },
    payload: { token: await tokenFromMail(ctx(), email, '/verify-email') },
  });

describe('ADMIN_EMAILS', () => {
  it('makes whoever verifies a listed address an admin, and nobody else', async () => {
    const owner = await signup(ctx().app, { email: OWNER });
    const stranger = await signup(ctx().app);
    // Signing up with the address proves nothing: it is not verified yet.
    expect(await roleOf(owner.id)).toBe('user');

    expect((await verify(owner.email)).statusCode).toBe(204);
    expect((await verify(stranger.email)).statusCode).toBe(204);

    expect(await roleOf(owner.id)).toBe('admin');
    expect(await roleOf(stranger.id)).toBe('user');

    // It takes effect on the next request, and leaves an audit trail.
    const me = await ctx().app.inject({ url: '/v1/me', headers: browser(owner.cookie) });
    expect(me.json().role).toBe('admin');
    const { rows } = await sql(
      `SELECT metadata FROM audit_log WHERE action = 'admin.role_changed' AND entity_id = $1`,
      [owner.id],
    );
    expect(rows[0].metadata).toEqual({ from: 'user', to: 'admin', via: 'config' });
  });

  it('matches the address without regard to case', async () => {
    const mixed = uniqueUser('mixed');
    const user = await signup(ctx().app, { ...mixed, email: `Owner2@Example.test` });
    const configured = promoteConfiguredAdmins(ctx().database.db, ['owner2@example.test']);
    expect(await configured).toEqual([]); // unverified
    await verify(user.email);
    expect(await roleOf(user.id)).toBe('user'); // not on the list this app was started with
    expect(await promoteConfiguredAdmins(ctx().database.db, ['owner2@example.test'])).toEqual([
      user.username,
    ]);
    expect(await roleOf(user.id)).toBe('admin');
  });

  it('promotes accounts verified before the list changed (the start-up pass), once', async () => {
    const user = await signup(ctx().app);
    await sql('UPDATE users SET email_verified_at = now() WHERE id = $1', [user.id]);
    const emails = [user.email];
    expect(await promoteConfiguredAdmins(ctx().database.db, emails)).toEqual([user.username]);
    expect(await promoteConfiguredAdmins(ctx().database.db, emails)).toEqual([]);
    const { rows } = await sql(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'admin.role_changed' AND entity_id = $1`,
      [user.id],
    );
    expect(rows[0].n).toBe(1);
  });

  it('never demotes, and never touches a banned account', async () => {
    const moderator = await signup(ctx().app);
    await sql(`UPDATE users SET email_verified_at = now(), role = 'moderator' WHERE id = $1`, [
      moderator.id,
    ]);
    const banned = await signup(ctx().app);
    await sql(`UPDATE users SET email_verified_at = now(), status = 'banned' WHERE id = $1`, [
      banned.id,
    ]);
    const admin = await signup(ctx().app);
    await sql(`UPDATE users SET email_verified_at = now(), role = 'admin' WHERE id = $1`, [
      admin.id,
    ]);

    const promoted = await promoteConfiguredAdmins(ctx().database.db, [
      moderator.email,
      banned.email,
      admin.email,
    ]);
    expect(promoted).toEqual([moderator.username]);
    expect(await roleOf(moderator.id)).toBe('admin');
    expect(await roleOf(banned.id)).toBe('user');
    expect(await roleOf(admin.id)).toBe('admin');

    // Leaving the list changes nothing.
    expect(await promoteConfiguredAdmins(ctx().database.db, [])).toEqual([]);
    expect(await roleOf(moderator.id)).toBe('admin');
  });
});
