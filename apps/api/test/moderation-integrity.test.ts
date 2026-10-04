import { describe, expect, it } from 'vitest';
import { RESOLVED_REPORT_RETENTION_DAYS } from '../src/modules/moderation/service';
import { setRole } from '../src/modules/moderation/staff';
import { useTestApp } from './support/app';
import { moderationFor } from './support/moderation';

const ctx = useTestApp();
const m = moderationFor(ctx);
const { as, sql } = m;

/** The database's own refusal, whatever the wording. */
async function refused(statement: string, params: unknown[] = []): Promise<string> {
  try {
    await sql(statement, params);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error(`the database accepted: ${statement}`);
}

async function decision() {
  const [ann, bob] = await m.users(2);
  const mod = await m.staff();
  const review = await m.review(ann!);
  await m.reportOk(bob!, 'review', review.id);
  const done = await m.act(mod, { action: 'hide', entityType: 'review', entityId: review.id });
  return { ann: ann!, bob: bob!, mod, review, done };
}

describe('the decision log is append-only', () => {
  it('refuses to change or delete a decision', async () => {
    const { done } = await decision();
    expect(
      await refused(`UPDATE moderation_actions SET message = 'edited' WHERE id = $1`, [done.id]),
    ).toMatch(/append-only/);
    expect(
      await refused(`UPDATE moderation_actions SET action = 'restore' WHERE id = $1`, [done.id]),
    ).toMatch(/append-only/);
    expect(
      await refused(`UPDATE moderation_actions SET created_at = now() WHERE id = $1`, [done.id]),
    ).toMatch(/append-only/);
    expect(await refused(`DELETE FROM moderation_actions WHERE id = $1`, [done.id])).toMatch(
      /append-only/,
    );
    // Reports point at decisions, so a plain TRUNCATE is refused by the foreign key; with
    // CASCADE it would be allowed, and the trigger refuses that.
    expect(await refused(`TRUNCATE moderation_actions`)).toMatch(/truncate/);
    expect(await refused(`TRUNCATE moderation_actions CASCADE`)).toMatch(/append-only/);
    expect(await sql(`SELECT 1 FROM moderation_actions WHERE id = $1`, [done.id])).toHaveLength(1);
  });

  it('lets an erased account’s references go empty — and only that', async () => {
    const { ann, mod, done } = await decision();
    // Pointing a decision at someone else is a change, not an erasure.
    expect(
      await refused(`UPDATE moderation_actions SET moderator_id = $2 WHERE id = $1`, [
        done.id,
        ann.id,
      ]),
    ).toMatch(/append-only/);
    // Emptying a reference together with any other change is refused too.
    expect(
      await refused(`UPDATE moderation_actions SET moderator_id = NULL, note = 'x' WHERE id = $1`, [
        done.id,
      ]),
    ).toMatch(/append-only/);

    await sql(`DELETE FROM users WHERE id = $1`, [mod.id]);
    await sql(`DELETE FROM users WHERE id = $1`, [ann.id]);
    const [row] = await sql<{
      moderator_id: string | null;
      target_user_id: string | null;
      action: string;
    }>(`SELECT moderator_id, target_user_id, action FROM moderation_actions WHERE id = $1`, [
      done.id,
    ]);
    expect(row).toEqual({ moderator_id: null, target_user_id: null, action: 'hide' });
  });
});

describe('the database refuses what the rules forbid', () => {
  it('reports: unknown reason, kind or status; open with a time; resolved without one; empty details; a second open one', async () => {
    const [ann, bob] = await m.users(2);
    const review = await m.review(ann!);
    const insert = (columns: string, values: string) =>
      refused(
        `INSERT INTO reports (reporter_id, entity_type, entity_id, ${columns}) VALUES ($1, 'review', $2, ${values})`,
        [bob!.id, review.id],
      );
    expect(await insert('reason', `'boring'`)).toMatch(/reports_reason_check/);
    expect(await insert('reason, status, resolved_at', `'spam', 'closed', now()`)).toMatch(
      /reports_status_check/,
    );
    expect(await insert('reason, resolved_at', `'spam', now()`)).toMatch(/reports_resolved_check/);
    expect(await insert('reason, status', `'spam', 'dismissed'`)).toMatch(/reports_resolved_check/);
    expect(await insert('reason, details', `'spam', ''`)).toMatch(/reports_details_check/);
    expect(
      await refused(
        `INSERT INTO reports (reporter_id, entity_type, entity_id, reason) VALUES ($1, 'activity', $2, 'spam')`,
        [bob!.id, review.id],
      ),
    ).toMatch(/reports_entity_type_check/);

    await sql(
      `INSERT INTO reports (reporter_id, entity_type, entity_id, reason) VALUES ($1, 'review', $2, 'spam')`,
      [bob!.id, review.id],
    );
    expect(await insert('reason', `'hate'`)).toMatch(/reports_open_uniq/);
    // Once resolved, the same person may report again.
    await sql(`UPDATE reports SET status = 'dismissed', resolved_at = now() WHERE entity_id = $1`, [
      review.id,
    ]);
    await sql(
      `INSERT INTO reports (reporter_id, entity_type, entity_id, reason) VALUES ($1, 'review', $2, 'spam')`,
      [bob!.id, review.id],
    );
  });

  it('decisions: only a suspension has an end; words and categories are bounded', async () => {
    const [ann] = await m.users(1);
    const insert = (action: string, extra: string, values = '') =>
      refused(
        `INSERT INTO moderation_actions (action, entity_type, entity_id, subject${extra}) VALUES ($1, 'user', $2, '{"label":"x","path":null}'${values})`,
        [action, ann!.id],
      );
    expect(await insert('suspend', '')).toMatch(/moderation_actions_expires_check/);
    expect(await insert('warn', ', expires_at', ', now()')).toMatch(
      /moderation_actions_expires_check/,
    );
    expect(await insert('explode', '')).toMatch(/moderation_actions_action_check/);
    expect(await insert('warn', ', category', `, 'boring'`)).toMatch(
      /moderation_actions_category_check/,
    );
    expect(await insert('warn', ', message', `, ''`)).toMatch(/moderation_actions_message_check/);
    expect(await insert('warn', ', message', `, '${'x'.repeat(1001)}'`)).toMatch(
      /moderation_actions_message_check/,
    );
    expect(await insert('warn', ', note', `, '${'x'.repeat(2001)}'`)).toMatch(
      /moderation_actions_note_check/,
    );
  });

  it('notices: a moderation notification points at a decision, and has no switch', async () => {
    const [ann] = await m.users(1);
    const insert = (entityType: string) =>
      refused(
        `INSERT INTO notifications (recipient_id, type, entity_type, entity_id, dedupe_key)
         VALUES ($1, 'moderation', $2, $1, 'k')`,
        [ann!.id, entityType],
      );
    expect(await insert('review')).toMatch(/notifications_type_entity_check/);
    expect(await insert('user')).toMatch(/notifications_type_entity_check/);
    expect(
      await refused(
        `INSERT INTO notification_preferences (user_id, type, in_app) VALUES ($1, 'moderation', false)`,
        [ann!.id],
      ),
    ).toMatch(/notification_preferences_type_check/);
    await sql(
      `INSERT INTO notifications (recipient_id, type, entity_type, entity_id, dedupe_key)
       VALUES ($1, 'moderation', 'moderation_action', $1, 'k')`,
      [ann!.id],
    );
  });
});

describe('every decision is audited, and all of it or none of it happens', () => {
  it('writes one audit entry per decision, with who did it, to what and the decision’s id', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const admin = await m.staff('admin');
    const review = await m.review(ann!);
    const list = await m.makeList(ann!);
    const comment = await m.comment(bob!, { review: review.id }, 'A comment');
    await m.reportOk(bob!, 'list', list.id);

    const decisions = [
      await m.act(mod, { action: 'hide', entityType: 'review', entityId: review.id }),
      await m.act(mod, {
        action: 'remove',
        entityType: 'review',
        entityId: review.id,
        message: 'No.',
      }),
      await m.act(mod, { action: 'restore', entityType: 'review', entityId: review.id }),
      await m.act(mod, { action: 'hide', entityType: 'comment', entityId: comment.id }),
      await m.act(mod, { action: 'dismiss', entityType: 'list', entityId: list.id }),
      await m.act(mod, { action: 'warn', entityType: 'user', entityId: ann!.id, message: 'Hmm.' }),
      await m.act(mod, {
        action: 'suspend',
        entityType: 'user',
        entityId: ann!.id,
        message: 'Rest.',
        until: m.days(2),
      }),
      await m.act(mod, { action: 'unsuspend', entityType: 'user', entityId: ann!.id }),
      await m.act(mod, {
        action: 'scrub',
        entityType: 'user',
        entityId: ann!.id,
        message: 'Tidy.',
      }),
      await m.act(admin, { action: 'ban', entityType: 'user', entityId: bob!.id, message: 'Out.' }),
      await m.act(admin, { action: 'unban', entityType: 'user', entityId: bob!.id }),
    ];
    for (const done of decisions) {
      const rows = await sql<{
        action: string;
        actor_id: string;
        entity_type: string;
        entity_id: string;
        metadata: { actionId: string };
      }>(
        `SELECT action, actor_id, entity_type, entity_id, metadata FROM audit_log WHERE metadata->>'actionId' = $1`,
        [done.id],
      );
      expect(rows, done.action).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action: `moderation.${done.action}`,
        entity_type: done.entityType,
        entity_id: done.entityId,
      });
      expect(rows[0]!.actor_id).toBe(done.moderator!.id);
    }
    const logged = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM moderation_actions`);
    const audited = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'moderation.%'`,
    );
    expect(audited[0]!.n).toBe(logged[0]!.n);
  });

  it('rolls the whole decision back when any part of it fails', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    const mediaId = review.media.id;
    await m.reportOk(bob!, 'review', review.id);
    await sql(`
      CREATE OR REPLACE FUNCTION test_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'audit is down'; END $$`);
    await sql(`CREATE TRIGGER test_refuse_audit BEFORE INSERT ON audit_log
               FOR EACH ROW WHEN (NEW.action = 'moderation.hide') EXECUTE FUNCTION test_refuse_audit()`);
    try {
      const res = await m.actRaw(mod, {
        action: 'hide',
        entityType: 'review',
        entityId: review.id,
      });
      expect(res.statusCode).toBe(500);
    } finally {
      await sql(`DROP TRIGGER test_refuse_audit ON audit_log`);
      await sql(`DROP FUNCTION test_refuse_audit()`);
    }
    // Nothing happened: not the state, not the count, not the log, not the reports, not the notice.
    expect(await m.column('reviews', review.id, 'moderation_state')).toBe('visible');
    expect(await m.reviewCount(mediaId)).toBe(1);
    expect(await sql(`SELECT 1 FROM moderation_actions WHERE entity_id = $1`, [review.id])).toEqual(
      [],
    );
    expect(
      (
        await sql<{ status: string }>(`SELECT status FROM reports WHERE entity_id = $1`, [
          review.id,
        ])
      )[0]!.status,
    ).toBe('open');
    expect(await m.items(ann!)).toEqual([]);
    // And the same decision goes through once the fault is gone.
    expect(
      (await m.actRaw(mod, { action: 'hide', entityType: 'review', entityId: review.id }))
        .statusCode,
    ).toBe(200);
  });
});

describe('erasing an account', () => {
  it('keeps the reports it filed, empties the copies of what it wrote, and drops its own notices', async () => {
    const [ann, bob, cy] = await m.users(3);
    const mod = await m.staff();
    const review = await m.review(ann!, { body: 'Text that goes with the account' });
    const other = await m.review(cy!);
    await m.reportOk(bob!, 'review', review.id, 'spam', 'My details');
    await m.reportOk(ann!, 'review', other.id, 'spam', 'Ann reports Cy');
    await m.act(mod, { action: 'warn', entityType: 'user', entityId: ann!.id, message: 'Warned.' });

    // Ann asks for deletion and the grace period passes.
    expect((await as(ann!).post('/v1/me/delete', { password: ann!.password })).statusCode).toBe(
      202,
    );
    await sql(`UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`, [
      ann!.id,
    ]);
    expect(await ctx().app.services.users.purgeDueAccounts()).toBeGreaterThanOrEqual(1);

    // What was copied of Ann's review into Bob's report is gone; only the label stays; the report remains.
    const [aboutAnn] = await sql<{
      snapshot: Record<string, unknown>;
      entity_owner_id: string | null;
      details: string;
    }>(`SELECT snapshot, entity_owner_id, details FROM reports WHERE entity_id = $1`, [review.id]);
    expect(aboutAnn!.entity_owner_id).toBeNull();
    expect(Object.keys(aboutAnn!.snapshot)).toEqual(['label']);
    expect(JSON.stringify(aboutAnn)).not.toContain('Text that goes with the account');
    // Ann's own report about Cy outlives her, anonymously.
    const [byAnn] = await sql<{ reporter_id: string | null; snapshot: { body: string } }>(
      `SELECT reporter_id, snapshot FROM reports WHERE entity_id = $1`,
      [other.id],
    );
    expect(byAnn!.reporter_id).toBeNull();
    expect(byAnn!.snapshot.body).toBe('A review.');
    // The decision stays in the log, without its person; the notice to Ann went with her.
    const [warned] = await sql<{ target_user_id: string | null; message: string }>(
      `SELECT target_user_id, message FROM moderation_actions WHERE action = 'warn' AND entity_id = $1`,
      [ann!.id],
    );
    expect(warned).toEqual({ target_user_id: null, message: 'Warned.' });
    expect(
      await sql(`SELECT 1 FROM notifications WHERE type = 'moderation' AND recipient_id = $1`, [
        ann!.id,
      ]),
    ).toEqual([]);
    // The case is still readable by moderators.
    const detail = await m.caseOf(mod, 'review', review.id);
    expect(detail.entityState).toBe('gone');
    expect(detail.reports).toHaveLength(1);
  });
});

describe('upkeep', () => {
  it('deletes resolved reports after a year and keeps the open ones, however old', async () => {
    const [ann, bob, cy, dee] = await m.users(4);
    const mod = await m.staff();
    const old = await m.review(ann!);
    const recent = await m.review(bob!);
    const open = await m.review(cy!);
    await m.reportOk(dee!, 'review', old.id);
    await m.reportOk(dee!, 'review', recent.id);
    await m.reportOk(dee!, 'review', open.id);
    await m.act(mod, { action: 'dismiss', entityType: 'review', entityId: old.id });
    await m.act(mod, { action: 'dismiss', entityType: 'review', entityId: recent.id });
    const longAgo = RESOLVED_REPORT_RETENTION_DAYS + 1;
    await sql(
      `UPDATE reports SET resolved_at = now() - make_interval(days => $2), created_at = now() - make_interval(days => $2)
       WHERE entity_id = $1`,
      [old.id, longAgo],
    );
    await sql(
      `UPDATE reports SET created_at = now() - make_interval(days => $2) WHERE entity_id = $1`,
      [open.id, longAgo],
    );

    expect(await ctx().app.services.moderation.maintain()).toBeGreaterThanOrEqual(1);
    const left = await sql<{ entity_id: string }>(
      `SELECT entity_id FROM reports WHERE entity_id = ANY($1::uuid[])`,
      [[old.id, recent.id, open.id]],
    );
    expect(left.map((row) => row.entity_id).sort()).toEqual([recent.id, open.id].sort());
    // The log of the decision itself stays (its report pointer simply empties).
    expect(
      await sql(`SELECT 1 FROM moderation_actions WHERE entity_id = $1`, [old.id]),
    ).toHaveLength(1);
  });

  it('runs with the nightly conversation job', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    await m.act(mod, { action: 'dismiss', entityType: 'review', entityId: review.id });
    await sql(`UPDATE reports SET resolved_at = now() - interval '400 days' WHERE entity_id = $1`, [
      review.id,
    ]);
    ctx().jobs.pending.push({ name: 'conversation.maintain', data: {} });
    await ctx().jobs.drain();
    expect(await sql(`SELECT 1 FROM reports WHERE entity_id = $1`, [review.id])).toEqual([]);
  });

  it('removes notices for decisions that no longer exist', async () => {
    const [ann] = await m.users(1);
    await sql(
      `INSERT INTO notifications (recipient_id, type, entity_type, entity_id, dedupe_key)
       VALUES ($1, 'moderation', 'moderation_action', $1, 'orphan')`,
      [ann!.id],
    );
    await ctx().app.services.notifications.maintain();
    expect(await sql(`SELECT 1 FROM notifications WHERE dedupe_key = 'orphan'`)).toEqual([]);
  });
});

describe('making staff', () => {
  it('sets a role from the command line only, and leaves an audit entry', async () => {
    const [ann] = await m.users(1);
    const db = ctx().app.db;
    expect(await setRole(db, `@${ann!.username.toUpperCase()}`, 'moderator')).toEqual({
      username: ann!.username,
      from: 'user',
      to: 'moderator',
    });
    expect((await as(ann!).get('/v1/admin/overview')).statusCode).toBe(200);
    const [entry] = await sql<{ actor_id: string | null; metadata: Record<string, string> }>(
      `SELECT actor_id, metadata FROM audit_log WHERE action = 'admin.role_changed' AND entity_id = $1`,
      [ann!.id],
    );
    expect(entry).toEqual({
      actor_id: null,
      metadata: { from: 'user', to: 'moderator', via: 'cli' },
    });

    // Nothing changes — and nothing is written — when the role is already that.
    await setRole(db, ann!.username, 'moderator');
    expect(
      await sql(`SELECT 1 FROM audit_log WHERE action = 'admin.role_changed' AND entity_id = $1`, [
        ann!.id,
      ]),
    ).toHaveLength(1);

    await setRole(db, ann!.username, 'user');
    expect((await as(ann!).get('/v1/admin/overview')).statusCode).toBe(403);
    await expect(setRole(db, 'nobody_here_x', 'admin')).rejects.toThrow(/No account named/);
    await expect(setRole(db, ann!.username, 'god')).rejects.toThrow(/Unknown role/);
  });

  it('cannot be done over HTTP by anyone: no route takes a role', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    // Routes that read a body ignore or refuse a stray `role`; either way it never reaches the account.
    await as(ann!).patch('/v1/me/profile', { role: 'admin' });
    await as(ann!).patch('/v1/me/settings', { role: 'admin' });
    const stray = await m.actRaw(mod, {
      action: 'warn',
      entityType: 'user',
      entityId: ann!.id,
      message: 'x',
      role: 'admin',
    } as never);
    expect(stray.statusCode).toBe(400);
    expect(
      (await sql<{ role: string }>(`SELECT role FROM users WHERE id = $1`, [ann!.id]))[0]!.role,
    ).toBe('user');
  });
});
