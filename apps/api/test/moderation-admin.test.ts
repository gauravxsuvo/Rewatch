import type {
  AdminOverview,
  AdminUser,
  AuditEntry,
  CaseDetail,
  ModerationActionRecord,
  Page,
  AdminUserDetail,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { moderationFor } from './support/moderation';

const ctx = useTestApp();
const m = moderationFor(ctx);
const { as, sql } = m;

/** GETs a page as `user` and returns its items. */
async function items<T>(user: Parameters<typeof as>[0], url: string): Promise<T[]> {
  const res = await as(user).get(url);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Page<T>>().items;
}

const MISSING = '00000000-0000-7000-8000-000000000000';

describe('who can open the tools', () => {
  it('every read needs a moderator; the raw audit trail needs an admin', async () => {
    const [ann, bob] = await m.users(2);
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    const mod = await m.staff('moderator');
    const admin = await m.staff('admin');

    const reads = [
      '/v1/admin/overview',
      '/v1/admin/cases',
      `/v1/admin/cases/review/${review.id}`,
      '/v1/admin/actions',
      '/v1/admin/content',
      '/v1/admin/users',
      `/v1/admin/users/${ann!.id}`,
    ];
    for (const url of reads) {
      expect((await as(null).get(url)).statusCode, `anonymous ${url}`).toBe(401);
      expect((await as(ann!).get(url)).statusCode, `user ${url}`).toBe(403);
      expect((await as(mod).get(url)).statusCode, `moderator ${url}`).toBe(200);
      expect((await as(admin).get(url)).statusCode, `admin ${url}`).toBe(200);
    }
    expect((await as(null).get('/v1/admin/audit')).statusCode).toBe(401);
    expect((await as(ann!).get('/v1/admin/audit')).statusCode).toBe(403);
    expect((await as(mod).get('/v1/admin/audit')).statusCode).toBe(403);
    expect((await as(admin).get('/v1/admin/audit')).statusCode).toBe(200);
  });

  it('deciding needs a moderator too, and ordinary people learn nothing from the answer', async () => {
    const [ann, bob] = await m.users(2);
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    const body = { action: 'hide', entityType: 'review', entityId: review.id };
    expect((await as(null).post('/v1/admin/actions', body)).statusCode).toBe(401);
    expect((await as(bob!).post('/v1/admin/actions', body)).statusCode).toBe(403);
    // The author cannot hide their own review through the tools either.
    expect((await as(ann!).post('/v1/admin/actions', body)).statusCode).toBe(403);
    expect(await m.column('reviews', review.id, 'moderation_state')).toBe('visible');
  });

  it('a suspended moderator can look but not decide', async () => {
    const [ann, bob] = await m.users(2);
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    const mod = await m.staff();
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [mod.id],
    );
    expect((await as(mod).get('/v1/admin/cases')).statusCode).toBe(200);
    const res = await m.actRaw(mod, { action: 'hide', entityType: 'review', entityId: review.id });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('account_suspended');
  });

  it('follows the role as it is now: a moderator made ordinary again is shut out at once', async () => {
    const mod = await m.staff();
    expect((await as(mod).get('/v1/admin/overview')).statusCode).toBe(200);
    await sql(`UPDATE users SET role = 'user' WHERE id = $1`, [mod.id]);
    expect((await as(mod).get('/v1/admin/overview')).statusCode).toBe(403);
  });
});

describe('the queue', () => {
  /** `count` reviews by different authors, reported by people at fixed times, oldest first. */
  async function seed(count: number, reporters = 1) {
    const mod = await m.staff();
    const authors = await m.users(count);
    const reviews = [];
    for (const author of authors) reviews.push(await m.review(author));
    const people = await m.users(reporters);
    for (const [i, review] of reviews.entries()) {
      // The first review gets the most reports.
      for (const person of people.slice(0, reporters - Math.min(i, reporters - 1))) {
        await m.reportOk(person, 'review', review.id, i % 2 === 0 ? 'spam' : 'hate');
      }
      await sql(
        `UPDATE reports SET created_at = now() - make_interval(mins => $2) WHERE entity_id = $1`,
        [review.id, (count - i) * 10],
      );
    }
    return { mod, reviews, authors };
  }

  it('lists things with open reports, the one waiting longest first, a page at a time', async () => {
    const { mod, reviews } = await seed(5);
    const ids = reviews.map((review) => review.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await m.cases(mod, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page.items.map((item) => item.entityId).filter((id) => ids.includes(id)));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual(ids);
  });

  it('can put the most reported first', async () => {
    const { mod, reviews } = await seed(4, 4);
    const queue = await m.cases(mod, '?sort=most_reported&limit=50');
    const mine = queue.items.filter((item) =>
      reviews.some((review) => review.id === item.entityId),
    );
    expect(mine.map((item) => item.reportCount)).toEqual([4, 3, 2, 1]);
    // And pages through them without losing or repeating one.
    const walked: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await m.cases(
        mod,
        `?sort=most_reported&limit=1${cursor ? `&cursor=${cursor}` : ''}`,
      );
      walked.push(...page.items.map((item) => item.entityId));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(walked).size).toBe(walked.length);
    expect(walked.filter((id) => reviews.some((review) => review.id === id))).toEqual(
      mine.map((item) => item.entityId),
    );
  });

  it('narrows by kind of thing and by reason, and says what each case is', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!, { body: 'A review that is reported' });
    const list = await m.makeList(ann!, { title: 'Reported list' });
    await m.reportOk(bob!, 'review', review.id, 'hate');
    await m.reportOk(bob!, 'list', list.id, 'spam');
    await m.reportOk(bob!, 'user', ann!.id, 'impersonation');

    const lists = await m.cases(mod, '?entityType=list&limit=100');
    expect(lists.items.map((item) => item.entityId)).toEqual([list.id]);
    expect(lists.items[0]).toMatchObject({
      entityType: 'list',
      label: 'List “Reported list”',
      entityState: 'visible',
      reportCount: 1,
      owner: { id: ann!.id, username: ann!.username, role: 'user', status: 'active' },
    });

    const hate = await m.cases(mod, '?reason=hate&limit=100');
    expect(hate.items.map((item) => item.entityId)).toContain(review.id);
    expect(hate.items.map((item) => item.entityId)).not.toContain(list.id);
    expect(hate.items.find((item) => item.entityId === review.id)!.excerpt).toBe(
      'A review that is reported',
    );

    const profiles = await m.cases(mod, '?entityType=user&limit=100');
    expect(profiles.items.find((item) => item.entityId === ann!.id)).toMatchObject({
      label: `@${ann!.username}`,
    });
  });

  it('drops a case once it is decided, and shows what became of the thing while it waits', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    const gone = await m.review(bob!);
    await m.reportOk(bob!, 'review', review.id);
    await m.reportOk(ann!, 'review', gone.id);
    await as(bob!).del(`/v1/reviews/${gone.id}`);

    const queue = await m.cases(mod, '?limit=100');
    expect(queue.items.find((item) => item.entityId === gone.id)!.entityState).toBe('deleted');
    await m.act(mod, { action: 'dismiss', entityType: 'review', entityId: review.id });
    expect((await m.cases(mod, '?limit=100')).items.map((item) => item.entityId)).not.toContain(
      review.id,
    );
  });

  it('refuses a tampered cursor or filter with a 400', async () => {
    const mod = await m.staff();
    for (const query of [
      '?cursor=garbage',
      `?cursor=${Buffer.from('{"at":"x","t":"review","id":"y"}').toString('base64url')}`,
      `?sort=most_reported&cursor=${Buffer.from(
        JSON.stringify({ at: new Date().toISOString(), t: 'review', id: MISSING }),
      ).toString('base64url')}`,
      '?sort=newest',
      '?entityType=activity',
      '?reason=boring',
      '?limit=0',
      '?limit=101',
    ]) {
      expect((await as(mod).get(`/v1/admin/cases${query}`)).statusCode, query).toBe(400);
    }
  });
});

describe('a case', () => {
  it('shows the thing as it is now, every report with its snapshot, and what moderators did', async () => {
    const [ann, bob, cy] = await m.users(3);
    const mod = await m.staff();
    const review = await m.review(ann!, { body: 'Text under review' });
    await m.reportOk(bob!, 'review', review.id, 'spam', 'Looks like an advert');
    await m.reportOk(cy!, 'review', review.id, 'hate');
    await m.act(mod, {
      action: 'hide',
      entityType: 'review',
      entityId: review.id,
      note: 'Pending',
    });
    await m.act(mod, { action: 'restore', entityType: 'review', entityId: review.id });

    const detail = await m.caseOf(mod, 'review', review.id);
    expect(detail).toMatchObject({
      entityType: 'review',
      entityId: review.id,
      entityState: 'visible',
      owner: { id: ann!.id },
      content: { kind: 'review', state: 'visible', body: 'Text under review', deleted: false },
    });
    expect(
      detail.reports.map((report) => [report.reporter?.username, report.reason, report.status]),
    ).toEqual(
      expect.arrayContaining([
        [bob!.username, 'spam', 'actioned'],
        [cy!.username, 'hate', 'actioned'],
      ]),
    );
    expect(detail.reports.find((report) => report.reason === 'spam')!.details).toBe(
      'Looks like an advert',
    );
    expect(detail.history.map((entry) => entry.action)).toEqual(['restore', 'hide']);
    expect(detail.history[1]!.note).toBe('Pending');
    expect(detail.history[1]!.moderator!.username).toBe(mod.username);
  });

  it('can be opened for any thing that exists (no reports needed); a 404 for one that does not, a 400 for a bad kind or id', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const review = await m.review(ann!);
    const unreported = await m.caseOf(mod, 'review', review.id);
    expect(unreported).toMatchObject({ entityState: 'visible', reports: [], history: [] });
    expect(unreported.content!.body).toBe('A review.');
    expect((await as(mod).get(`/v1/admin/cases/review/${MISSING}`)).statusCode).toBe(404);
    expect((await as(mod).get(`/v1/admin/cases/activity/${review.id}`)).statusCode).toBe(400);
    expect((await as(mod).get('/v1/admin/cases/review/not-a-uuid')).statusCode).toBe(400);
  });

  it('is still readable when the reporter or the owner has gone', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    await sql(`DELETE FROM users WHERE id = $1`, [bob!.id]);
    const detail = await m.caseOf(mod, 'review', review.id);
    expect(detail.reports[0]!.reporter).toBeNull();
    expect(detail.owner!.id).toBe(ann!.id);
  });
});

describe('people', () => {
  it('finds accounts by the start of a username or display name, status or role', async () => {
    const mod = await m.staff();
    const [ann, bob] = await m.users(2);
    await as(ann!).patch('/v1/me/profile', { displayName: 'Zebulon Quux' });
    await sql(`UPDATE users SET status = 'banned' WHERE id = $1`, [bob!.id]);

    const byName = await items<AdminUser>(mod, '/v1/admin/users?q=zebu');
    expect(byName.map((user) => user.id)).toEqual([ann!.id]);
    const byUsername = await items<AdminUser>(
      mod,
      `/v1/admin/users?q=${ann!.username.slice(0, 8)}`,
    );
    expect(byUsername.map((user) => user.id)).toContain(ann!.id);
    const banned = await items<AdminUser>(mod, '/v1/admin/users?status=banned&limit=100');
    expect(banned.map((user) => user.id)).toContain(bob!.id);
    expect(banned.every((user) => user.status === 'banned')).toBe(true);
    const staff = await items<AdminUser>(mod, '/v1/admin/users?role=moderator&limit=100');
    expect(staff.map((user) => user.id)).toContain(mod.id);
    // A wildcard is text, not a pattern.
    expect(await items<AdminUser>(mod, '/v1/admin/users?q=%25')).toEqual([]);
    expect((await as(mod).get('/v1/admin/users?q=')).statusCode).toBe(400);
  });

  it('pages through everyone without repeats', async () => {
    const mod = await m.staff();
    await m.users(5);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<AdminUser> = (
        await as(mod).get(`/v1/admin/users?limit=3${cursor ? `&cursor=${cursor}` : ''}`)
      ).json();
      seen.push(...page.items.map((user) => user.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThanOrEqual(6);
  });

  it('shows a record: counts, reports against and by them, recent decisions; only admins see the email', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff('moderator');
    const admin = await m.staff('admin');
    const review = await m.review(ann!);
    await m.comment(ann!, { review: review.id }, 'Hello');
    await m.makeList(ann!);
    await m.reportOk(bob!, 'review', review.id);
    await m.reportOk(ann!, 'user', bob!.id);
    await m.act(mod, {
      action: 'warn',
      entityType: 'user',
      entityId: ann!.id,
      message: 'Be kind.',
    });

    const asMod = (await as(mod).get(`/v1/admin/users/${ann!.id}`)).json<AdminUserDetail>();
    expect(asMod.user).toMatchObject({
      id: ann!.id,
      username: ann!.username,
      role: 'user',
      status: 'active',
      email: null,
    });
    expect(asMod.counts).toMatchObject({
      reviews: 1,
      comments: 1,
      lists: 1,
      reportsAgainstOpen: 1,
      reportsAgainstTotal: 1,
      reportsFiled: 1,
      actions: 1,
    });
    expect(asMod.history.map((entry) => entry.action)).toEqual(['warn']);

    const asAdmin = (await as(admin).get(`/v1/admin/users/${ann!.id}`)).json<AdminUserDetail>();
    expect(asAdmin.user.email).toBe(ann!.email);
    expect((await as(mod).get(`/v1/admin/users/${MISSING}`)).statusCode).toBe(404);
  });
});

describe('the overview and the log', () => {
  it('counts what is waiting and what was decided', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const before = (await as(mod).get('/v1/admin/overview')).json<AdminOverview>();
    const review = await m.review(ann!);
    const list = await m.makeList(ann!);
    await m.reportOk(bob!, 'review', review.id);
    await m.reportOk(bob!, 'list', list.id);
    await m.act(mod, { action: 'hide', entityType: 'review', entityId: review.id });
    await m.act(mod, { action: 'remove', entityType: 'list', entityId: list.id, message: 'No.' });
    await m.act(mod, {
      action: 'suspend',
      entityType: 'user',
      entityId: ann!.id,
      message: 'Cool off.',
      until: m.days(3),
    });
    const after = (await as(mod).get('/v1/admin/overview')).json<AdminOverview>();
    expect(after.hiddenContent - before.hiddenContent).toBe(1);
    expect(after.removedContent - before.removedContent).toBe(1);
    expect(after.activeSuspensions - before.activeSuspensions).toBe(1);
    expect(after.actionsLast7Days - before.actionsLast7Days).toBe(3);
    expect(after.openCases).toBe(before.openCases);
  });

  it('reports the queue size and the oldest wait', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id);
    await sql(`UPDATE reports SET created_at = now() - interval '3 days' WHERE entity_id = $1`, [
      review.id,
    ]);
    const overview = (await as(mod).get('/v1/admin/overview')).json<AdminOverview>();
    expect(overview.openCases).toBeGreaterThanOrEqual(1);
    expect(overview.openReports).toBeGreaterThanOrEqual(1);
    expect(Date.now() - Date.parse(overview.oldestOpenAt!)).toBeGreaterThanOrEqual(
      3 * 86_400_000 - 5000,
    );
  });

  it('lists decisions newest first and narrows them by thing, person, moderator and kind', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const other = await m.staff();
    const review = await m.review(ann!);
    const list = await m.makeList(bob!);
    await m.act(mod, { action: 'hide', entityType: 'review', entityId: review.id });
    await m.act(other, {
      action: 'remove',
      entityType: 'list',
      entityId: list.id,
      message: 'Rules.',
    });
    await m.act(mod, { action: 'restore', entityType: 'review', entityId: review.id });

    const get = (query: string) => items<ModerationActionRecord>(mod, `/v1/admin/actions${query}`);
    expect((await get(`?entityId=${review.id}`)).map((entry) => entry.action)).toEqual([
      'restore',
      'hide',
    ]);
    expect((await get(`?targetUserId=${bob!.id}`)).map((entry) => entry.action)).toEqual([
      'remove',
    ]);
    expect((await get(`?moderatorId=${other.id}`)).map((entry) => entry.action)).toEqual([
      'remove',
    ]);
    expect(
      (await get(`?action=hide&entityType=review&entityId=${review.id}`)).map(
        (entry) => entry.action,
      ),
    ).toEqual(['hide']);
    const everything = await get('?limit=3');
    expect(everything.map((entry) => entry.action)).toEqual(['restore', 'remove', 'hide']);
    expect(everything[1]).toMatchObject({
      subject: { label: expect.stringContaining('List') },
      message: 'Rules.',
      target: { username: bob!.username },
      moderator: { username: other.username },
    });
    expect((await as(mod).get('/v1/admin/actions?cursor=garbage')).statusCode).toBe(400);
    expect((await as(mod).get('/v1/admin/actions?action=explode')).statusCode).toBe(400);
  });

  it('keeps the raw audit trail for admins: every decision, with where it came from', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const admin = await m.staff('admin');
    const review = await m.review(ann!);
    const done = await m.act(mod, {
      action: 'hide',
      entityType: 'review',
      entityId: review.id,
      category: 'spam',
    });

    const entry = (await items<AuditEntry>(admin, '/v1/admin/audit?action=moderation.')).find(
      (item) => item.entityId === review.id,
    )!;
    expect(entry).toMatchObject({
      action: 'moderation.hide',
      entityType: 'review',
      actor: { username: mod.username },
      metadata: { actionId: done.id, targetUserId: ann!.id, category: 'spam', resolvedReports: 0 },
    });
    expect(entry.ip).toBe(mod.ip);
    expect((await as(admin).get('/v1/admin/audit?action=Moderation')).statusCode).toBe(400);
    const logins = await items<AuditEntry>(admin, '/v1/admin/audit?action=auth.login');
    expect(logins.every((item) => item.action.startsWith('auth.login'))).toBe(true);
  });

  it('is a CaseDetail for the thing, whatever the person reading it is called', async () => {
    const [ann] = await m.users(1);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.act(mod, { action: 'hide', entityType: 'review', entityId: review.id });
    const detail: CaseDetail = await m.caseOf(mod, 'review', review.id);
    expect(detail.entityState).toBe('hidden');
    expect(detail.content!.state).toBe('hidden');
  });
});
