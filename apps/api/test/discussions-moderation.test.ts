import type {
  AdminContent,
  AdminOverview,
  Comment,
  Discussion,
  Notification,
  Page,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { discussionsFor } from './support/discussions';

const ctx = useTestApp();
const d = discussionsFor(ctx);
const { as, sql, works } = d;

const errorOf = (res: { json: () => unknown }) => (res.json() as { error: { code: string } }).error;

const hide = (mod: Parameters<typeof d.act>[0], type: string, id: string, extra = {}) =>
  d.act(mod, { action: 'hide', entityType: type, entityId: id, ...extra });
const remove = (mod: Parameters<typeof d.act>[0], type: string, id: string, extra = {}) =>
  d.act(mod, {
    action: 'remove',
    entityType: type,
    entityId: id,
    message: 'Against the rules.',
    ...extra,
  });
const restore = (mod: Parameters<typeof d.act>[0], type: string, id: string) =>
  d.act(mod, { action: 'restore', entityType: type, entityId: id });

describe('reporting a discussion', () => {
  it('files a report about what the reporter can open, and not about their own', async () => {
    const [ann, bob] = await d.users(2);
    const mod = await d.staff();
    const thread = await d.start(
      ann!,
      { mediaId: await works.film() },
      { title: 'Bad thread', body: 'Spammy text' },
    );

    const own = await d.report(ann!, {
      entityType: 'discussion',
      entityId: thread.id,
      reason: 'spam',
    });
    expect(own.statusCode).toBe(400);
    expect(errorOf(own).code).toBe('own_content');
    expect(
      (
        await as(null).post('/v1/reports', {
          entityType: 'discussion',
          entityId: thread.id,
          reason: 'spam',
        })
      ).statusCode,
    ).toBe(401);

    const first = await d.reportOk(bob!, 'discussion', thread.id, 'spam', 'It is an advert.');
    expect(first.statusCode).toBe(201);
    expect((await d.reportOk(bob!, 'discussion', thread.id, 'spam')).statusCode).toBe(200); // again: nothing new

    const queue = await d.cases(mod, '?entityType=discussion');
    const found = queue.items.find((item) => item.entityId === thread.id);
    expect(found).toMatchObject({
      entityType: 'discussion',
      reportCount: 1,
      entityState: 'visible',
      owner: { id: ann!.id },
      label: 'Discussion “Bad thread”',
    });
    expect(found!.excerpt).toContain('Spammy text');
    const detail = await d.caseOf(mod, 'discussion', thread.id);
    expect(detail.content).toMatchObject({
      kind: 'discussion',
      state: 'visible',
      path: `/discussions/${thread.id}`,
    });
    expect(detail.content!.details).toMatchObject({
      title: 'Bad thread',
      replies: 0,
      votes: 0,
      locked: false,
    });
    expect(detail.reports[0]!.snapshot).toMatchObject({ label: 'Discussion “Bad thread”' });
  });

  it('refuses a report about something the reporter cannot open', async () => {
    const [ann, bob] = await d.users(2);
    const thread = await d.start(ann!, { mediaId: await works.film() });
    await as(ann!).post(`/v1/users/${bob!.username}/block`);
    expect(
      (await d.report(bob!, { entityType: 'discussion', entityId: thread.id, reason: 'spam' }))
        .statusCode,
    ).toBe(404);
  });
});

describe('hiding and removing a discussion', () => {
  it('takes it from everyone but its author, who reads it with a notice, and brings it back', async () => {
    const [ann, bob, cy] = await d.users(3);
    const mod = await d.staff();
    const film = await works.film();
    const thread = await d.start(
      ann!,
      { mediaId: film },
      { title: 'Questionable', body: 'My long take' },
    );
    await d.reply(bob!, thread.id, 'A fair reply.');
    await d.vote(bob!, thread.id);
    await d.reportOk(cy!, 'discussion', thread.id, 'harassment');

    const done = await hide(mod, 'discussion', thread.id, {
      category: 'harassment',
      message: 'Too heated.',
    });
    expect(done).toMatchObject({ action: 'hide', resolvedReports: 1, target: { id: ann!.id } });

    // Gone for everybody else, everywhere: the page, the replies, the lists, the vote, the report.
    for (const who of [bob!, cy!, null]) {
      expect((await d.readRaw(who, thread.id)).statusCode).toBe(404);
      expect((await as(who).get(`/v1/discussions/${thread.id}/comments`)).statusCode).toBe(404);
    }
    expect((await d.forMedia(bob!, film)).items).toEqual([]);
    expect((await d.hub(bob!)).items.some((item) => item.id === thread.id)).toBe(false);
    expect((await d.vote(cy!, thread.id)).statusCode).toBe(404);
    expect((await d.replyRaw(cy!, thread.id, { body: 'Hello?' })).statusCode).toBe(404);
    expect(
      (await d.report(cy!, { entityType: 'discussion', entityId: thread.id, reason: 'spam' }))
        .statusCode,
    ).toBe(404);

    // The author: still theirs, with the notice and their text, but nothing to do with it except delete it.
    const own = await d.read(ann!, thread.id);
    expect(own).toMatchObject({
      body: 'My long take',
      moderation: { state: 'hidden', category: 'harassment', message: 'Too heated.' },
      permissions: {
        edit: false,
        delete: true,
        lock: false,
        pin: false,
        reply: false,
        vote: false,
      },
    });
    expect((await d.forMedia(ann!, film)).items).toEqual([]); // lists are for the public view
    const edit = await as(ann!).patch(`/v1/discussions/${thread.id}`, { title: 'Please?' });
    expect(edit.statusCode).toBe(409);
    expect(errorOf(edit).code).toBe('content_moderated');
    expect((await d.pin(mod, thread.id)).statusCode).toBe(409);
    expect((await as(ann!).get(`/v1/discussions/${thread.id}/comments`)).statusCode).toBe(404);
    // They were told.
    const notices = (await d.items(ann!)).filter((n) => n.type === 'moderation') as Array<
      Extract<Notification, { type: 'moderation' }>
    >;
    expect(notices[0]).toMatchObject({
      action: 'hide',
      subject: { kind: 'discussion', path: `/discussions/${thread.id}` },
    });

    await restore(mod, 'discussion', thread.id);
    const back = await d.read(bob!, thread.id);
    expect(back).toMatchObject({
      moderation: null,
      body: 'My long take',
      replyCount: 1,
      voteCount: 1,
    });
    expect((await d.forMedia(bob!, film)).items.map((item) => item.id)).toEqual([thread.id]);
    expect((await d.repliesOf(bob!, thread.id)).items).toHaveLength(1);
  });

  it('withholds a removed discussion’s text from its author too', async () => {
    const [ann, bob] = await d.users(2);
    const mod = await d.staff();
    const secret = 'text that must go plugh';
    const thread = await d.start(ann!, { mediaId: await works.film() }, { body: secret });
    await remove(mod, 'discussion', thread.id, { category: 'hate', message: 'Hateful.' });
    const own = await d.read(ann!, thread.id);
    expect(own.body).toBeNull();
    expect(own.moderation).toMatchObject({
      state: 'removed',
      category: 'hate',
      message: 'Hateful.',
    });
    const everywhere = [
      (await as(ann!).get(`/v1/discussions/${thread.id}`)).body,
      (await as(ann!).get('/v1/notifications')).body,
    ].join('\n');
    expect(everywhere).not.toContain(secret);
    expect((await d.readRaw(bob!, thread.id)).statusCode).toBe(404);
    // The author can still delete it, and then the case is a deleted thing.
    expect((await as(ann!).del(`/v1/discussions/${thread.id}`)).statusCode).toBe(204);
    const gone = await d.actRaw(mod, {
      action: 'restore',
      entityType: 'discussion',
      entityId: thread.id,
    });
    expect(gone.statusCode).toBe(409);
  });

  it('keeps counts and content lists for moderators', async () => {
    const [ann] = await d.users(1);
    const mod = await d.staff();
    const before = (await as(mod).get('/v1/admin/overview')).json<AdminOverview>();
    const thread = await d.start(ann!, { mediaId: await works.film() });
    await hide(mod, 'discussion', thread.id);
    const during = (await as(mod).get('/v1/admin/overview')).json<AdminOverview>();
    expect(during.hiddenContent).toBe(before.hiddenContent + 1);
    const listed = (await as(mod).get('/v1/admin/content?type=discussion')).json<
      Page<AdminContent>
    >();
    expect(listed.items.map((item) => item.id)).toContain(thread.id);
    expect(listed.items.find((item) => item.id === thread.id)).toMatchObject({
      kind: 'discussion',
      state: 'hidden',
    });
    const detail = (await as(mod).get(`/v1/admin/users/${ann!.id}`)).json<{
      counts: { discussions: number };
    }>();
    expect(detail.counts.discussions).toBeGreaterThanOrEqual(1);
    await restore(mod, 'discussion', thread.id);
    const after = (await as(mod).get('/v1/admin/overview')).json<AdminOverview>();
    expect(after.hiddenContent).toBe(before.hiddenContent);
  });

  it('takes a pinned discussion from its list with it, and refuses to close one that is hidden', async () => {
    const [ann] = await d.users(1);
    const mod = await d.staff();
    const film = await works.film();
    const thread = await d.start(ann!, { mediaId: film });
    expect((await d.pin(mod, thread.id)).statusCode).toBe(200);
    expect((await d.forMedia(null, film)).items[0]).toMatchObject({ id: thread.id, pinned: true });
    await hide(mod, 'discussion', thread.id);
    expect((await d.forMedia(null, film)).items).toEqual([]);
    expect((await d.lock(mod, thread.id)).statusCode).toBe(409);
    await restore(mod, 'discussion', thread.id);
    expect((await d.forMedia(null, film)).items[0]).toMatchObject({
      id: thread.id,
      pinned: true,
      locked: false,
    });
    expect((await d.lock(mod, thread.id)).statusCode).toBe(200);
  });
});

describe('moderating a reply', () => {
  it('reports it as a comment, and hiding it leaves the discussion’s count', async () => {
    const [ann, bob, cy] = await d.users(3);
    const mod = await d.staff();
    const thread = await d.start(ann!, { mediaId: await works.film() }, { title: 'The Ending' });
    const mine = await d.reply(bob!, thread.id, 'Rude reply.');
    const nested = await d.reply(cy!, thread.id, 'Reply to the rude one.', mine.id);
    expect((await d.read(null, thread.id)).replyCount).toBe(2);

    await d.reportOk(ann!, 'comment', mine.id, 'harassment');
    const detail = await d.caseOf(mod, 'comment', mine.id);
    expect(detail.content).toMatchObject({
      label: 'Reply in the discussion “The Ending”',
      path: `/discussions/${thread.id}#comment-${mine.id}`,
      details: { on: 'discussion', reply: false },
    });

    await hide(mod, 'comment', mine.id, { message: 'Rude.' });
    expect((await d.read(null, thread.id)).replyCount).toBe(1);
    // It stays as a placeholder for the reply under it; its author reads it with a notice.
    const top = await d.repliesOf(cy!, thread.id);
    expect(top.items).toHaveLength(1);
    expect(top.items[0]).toMatchObject({ id: mine.id, body: null, author: null });
    const own = await d.repliesOf(bob!, thread.id);
    expect(own.items[0]).toMatchObject({
      id: mine.id,
      body: 'Rude reply.',
      moderation: { state: 'hidden' },
    });

    await restore(mod, 'comment', mine.id);
    expect((await d.read(null, thread.id)).replyCount).toBe(2);
    expect(nested.discussionId).toBe(thread.id);
  });

  it('is not enough for the discussion’s author to remove a reply they dislike', async () => {
    const [ann, bob] = await d.users(2);
    const thread = await d.start(ann!, { mediaId: await works.film() });
    const theirs = await d.reply(bob!, thread.id, 'Mine to keep.');
    expect((await as(ann!).del(`/v1/comments/${theirs.id}`)).statusCode).toBe(404);
    // They can report it.
    await d.reportOk(ann!, 'comment', theirs.id, 'other');
  });
});

describe('suspended accounts', () => {
  it('can read discussions but not start, reply, vote, lock or edit', async () => {
    const [ann, sam, other] = await d.users(3);
    const mod = await d.staff();
    const film = await works.film();
    const thread = await d.start(ann!, { mediaId: film });
    const mine = await d.start(sam!, { mediaId: film });
    await d.act(mod, {
      action: 'suspend',
      entityType: 'user',
      entityId: sam!.id,
      message: 'Cool off.',
      until: d.days(3),
    });
    const suspended = async (res: { statusCode: number; json: () => unknown }) => {
      expect(res.statusCode).toBe(403);
      expect(errorOf(res).code).toBe('account_suspended');
    };
    await suspended(await d.startRaw(sam!, { mediaId: film, title: 'Hello' }));
    await suspended(await d.replyRaw(sam!, thread.id, { body: 'Hi' }));
    await suspended(await d.vote(sam!, thread.id));
    await suspended(await d.lock(sam!, mine.id));
    await suspended(await as(sam!).patch(`/v1/discussions/${mine.id}`, { title: 'Changed' }));
    await suspended(await as(sam!).del(`/v1/discussions/${mine.id}`));
    expect((await d.readRaw(sam!, thread.id)).statusCode).toBe(200);
    expect((await d.forMedia(sam!, film)).items.length).toBe(2);
    expect(other).toBeDefined();
  });

  it('see a banned author’s discussions disappear, and come back on unban', async () => {
    const [ann, bob] = await d.users(2);
    const admin = await d.staff('admin');
    const film = await works.film();
    const thread = await d.start(ann!, { mediaId: film });
    await d.act(admin, { action: 'ban', entityType: 'user', entityId: ann!.id, message: 'Bye.' });
    expect((await d.readRaw(bob!, thread.id)).statusCode).toBe(404);
    expect((await d.forMedia(bob!, film)).items).toEqual([]);
    await d.act(admin, { action: 'unban', entityType: 'user', entityId: ann!.id });
    expect((await d.readRaw(bob!, thread.id)).statusCode).toBe(200);
  });
});

describe('what the case page shows for a deleted discussion', () => {
  it('keeps the report and the words moderators saw', async () => {
    const [ann, bob] = await d.users(2);
    const mod = await d.staff();
    const thread = await d.start(
      ann!,
      { mediaId: await works.film() },
      { title: 'Doomed thread', body: 'Evidence' },
    );
    await d.reportOk(bob!, 'discussion', thread.id, 'spam');
    await as(ann!).del(`/v1/discussions/${thread.id}`);
    const detail = await d.caseOf(mod, 'discussion', thread.id);
    expect(detail.entityState).toBe('deleted');
    expect(detail.reports[0]!.snapshot).toMatchObject({ label: 'Discussion “Doomed thread”' });
    const dismissed = await d.act(mod, {
      action: 'dismiss',
      entityType: 'discussion',
      entityId: thread.id,
    });
    expect(dismissed.resolvedReports).toBe(1);
    expect((await sql(`SELECT 1 FROM comments WHERE discussion_id = $1`, [thread.id])).length).toBe(
      0,
    );
  });
});

void ({} as Comment | Discussion);
