import type { Comment, Discussion, Notification } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup } from './support/auth';
import { discussionsFor } from './support/discussions';

const ctx = useTestApp();
const d = discussionsFor(ctx);
const { as, sql, works } = d;

const MISSING = '00000000-0000-7000-8000-000000000000';
const errorOf = (res: { json: () => unknown }) =>
  (res.json() as { error: { code: string; details?: { fields?: Array<{ path: string }> } } }).error;

const users = async (count: number) =>
  Promise.all(Array.from({ length: count }, () => signup(ctx().app)));

describe('starting a discussion', () => {
  it('starts one about a film, with its author, counts and what the author may do', async () => {
    const [alice] = await users(1);
    const film = await works.film({ title: 'The Long Take' });
    const started = await d.start(
      alice!,
      { mediaId: film },
      { title: '  Best scene?  ', body: 'Mine is the finale.' },
    );
    expect(started).toMatchObject({
      title: 'Best scene?',
      body: 'Mine is the finale.',
      subject: { kind: 'media', media: { id: film, title: 'The Long Take' } },
      author: { id: alice!.id, username: alice!.username },
      voteCount: 0,
      replyCount: 0,
      votedByMe: false,
      pinned: false,
      locked: false,
      lockedByStaff: false,
      shielded: false,
      containsSpoilers: false,
      spoilerThrough: null,
      editedAt: null,
      moderation: null,
      permissions: { edit: true, delete: true, lock: true, pin: false, reply: true, vote: false },
    });
    expect(started.lastActivityAt).toBe(started.createdAt);
    // Anyone can read it; a stranger may vote and reply but not edit.
    const [bob] = await users(1);
    const seen = await d.read(bob!, started.id);
    expect(seen.permissions).toEqual({
      edit: false,
      delete: false,
      lock: false,
      pin: false,
      reply: true,
      vote: true,
    });
    const anonymous = await d.read(null, started.id);
    expect(anonymous.permissions).toEqual({
      edit: false,
      delete: false,
      lock: false,
      pin: false,
      reply: false,
      vote: false,
    });
  });

  it('starts one about a person, and an address merged away leads to the survivor', async () => {
    const [alice] = await users(1);
    const duplicate = await works.person('Dup Director');
    const survivor = await works.person('Real Director');
    await sql(`UPDATE people SET merged_into_id = $1 WHERE id = $2`, [survivor, duplicate]);
    const started = await d.start(alice!, { personId: duplicate });
    expect(started.subject).toMatchObject({ kind: 'person', person: { id: survivor } });
  });

  it('takes a title alone', async () => {
    const [alice] = await users(1);
    const res = await d.startRaw(alice!, {
      mediaId: await works.film(),
      title: 'Is it worth a rewatch?',
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<Discussion>().body).toBe('');
  });

  it('refuses what makes no sense', async () => {
    const [alice] = await users(1);
    const film = await works.film();
    const person = await works.person();
    const good = { mediaId: film, title: 'Fine' };

    expect((await d.startRaw(null, good)).statusCode).toBe(401);
    expect((await d.startRaw(alice!, { mediaId: film })).statusCode).toBe(400); // no title
    expect((await d.startRaw(alice!, { mediaId: film, title: '   ' })).statusCode).toBe(400);
    expect((await d.startRaw(alice!, { mediaId: film, title: 'x'.repeat(141) })).statusCode).toBe(
      400,
    );
    expect((await d.startRaw(alice!, { mediaId: film, title: 'two\nlines' })).statusCode).toBe(400);
    expect((await d.startRaw(alice!, { ...good, body: 'x'.repeat(10_001) })).statusCode).toBe(400);
    expect((await d.startRaw(alice!, { ...good, extra: 1 })).statusCode).toBe(400);
    expect((await d.startRaw(alice!, { title: 'Nothing to be about' })).statusCode).toBe(400);
    expect((await d.startRaw(alice!, { ...good, personId: person })).statusCode).toBe(400);
    expect((await d.startRaw(alice!, { mediaId: MISSING, title: 'Gone' })).statusCode).toBe(404);
    expect((await d.startRaw(alice!, { personId: MISSING, title: 'Gone' })).statusCode).toBe(404);

    // A work that is hidden as adult, or merged away, is not a place to talk.
    const adult = await works.film();
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    expect((await d.startRaw(alice!, { mediaId: adult, title: 'No' })).statusCode).toBe(404);
    const merged = await works.film();
    await sql(`UPDATE media SET merged_into_id = $1 WHERE id = $2`, [film, merged]);
    expect((await d.startRaw(alice!, { mediaId: merged, title: 'No' })).statusCode).toBe(404);
  });

  it('allows ten an hour per person', async () => {
    const [alice, bob] = await users(2);
    const film = await works.film();
    for (let n = 0; n < 10; n += 1) await d.start(alice!, { mediaId: film });
    const eleventh = await d.startRaw(alice!, { mediaId: film, title: 'One too many' });
    expect(eleventh.statusCode, eleventh.body).toBe(429);
    expect(errorOf(eleventh).code).toBe('rate_limited');
    await d.start(bob!, { mediaId: film }); // the cap is per person
    await d.age(alice!.id);
    await d.start(alice!, { mediaId: film });
  });
});

describe('the lists', () => {
  it('orders a work’s discussions by activity, by newest, and by votes', async () => {
    const [author, a, b, c] = await users(4);
    const film = await works.film();
    const first = await d.start(author!, { mediaId: film });
    const second = await d.start(author!, { mediaId: film });
    const third = await d.start(author!, { mediaId: film });
    expect((await d.forMedia(null, film, '?sort=new')).items.map((i) => i.id)).toEqual([
      third.id,
      second.id,
      first.id,
    ]);
    // The default is by activity: a reply to the oldest brings it to the top.
    await d.reply(a!, first.id, 'Still thinking about this.');
    expect((await d.forMedia(null, film)).items.map((i) => i.id)).toEqual([
      first.id,
      third.id,
      second.id,
    ]);
    // Most voted first; ties fall back to the newer one.
    expect((await d.vote(a!, second.id)).statusCode).toBe(200);
    expect((await d.vote(b!, second.id)).statusCode).toBe(200);
    expect((await d.vote(c!, third.id)).statusCode).toBe(200);
    const top = await d.forMedia(null, film, '?sort=top');
    expect(top.items.map((i) => i.id)).toEqual([second.id, third.id, first.id]);
    expect(top.items.map((i) => i.voteCount)).toEqual([2, 1, 0]);
    expect(top.items.find((i) => i.id === first.id)?.replyCount).toBe(1);
  });

  it('pages every order without gaps or repeats', async () => {
    const [author, voter] = await users(2);
    const film = await works.film();
    const made: string[] = [];
    for (let n = 0; n < 7; n += 1) made.push((await d.start(author!, { mediaId: film })).id);
    // Some votes and replies so the three orders differ and have ties.
    await d.vote(voter!, made[1]!);
    await d.vote(voter!, made[4]!);
    await d.reply(voter!, made[0]!, 'Hello');
    for (const sort of ['active', 'new', 'top']) {
      const ids = await d.allPages(null, `/v1/media/${film}/discussions?sort=${sort}`, 3);
      expect(ids, sort).toHaveLength(7);
      expect(new Set(ids).size, sort).toBe(7);
      expect([...ids].sort(), sort).toEqual([...made].sort());
    }
  });

  it('puts pinned discussions first on the first page only', async () => {
    const [author] = await users(1);
    const mod = await d.staff();
    const film = await works.film();
    const old = await d.start(author!, { mediaId: film });
    const rest: string[] = [];
    for (let n = 0; n < 4; n += 1) rest.push((await d.start(author!, { mediaId: film })).id);
    expect((await d.pin(mod, old.id)).statusCode).toBe(200);
    const first = await d.forMedia(null, film, '?sort=new&limit=2');
    expect(first.items.map((i) => i.id)).toEqual([old.id, rest[3], rest[2]]);
    expect(first.items[0]!.pinned).toBe(true);
    const second = await d.forMedia(null, film, `?sort=new&limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((i) => i.id)).toEqual([rest[1], rest[0]]);
    expect(second.items.every((i) => !i.pinned)).toBe(true);
    // Every order shows it first, and none shows it twice.
    for (const sort of ['active', 'top']) {
      const ids = await d.allPages(null, `/v1/media/${film}/discussions?sort=${sort}`, 2);
      expect(ids[0], sort).toBe(old.id);
      expect(new Set(ids).size, sort).toBe(ids.length);
    }
  });

  it('sends no text in a list, so nothing in a list can give things away', async () => {
    const [author] = await users(1);
    const film = await works.film();
    const secret = 'the butler did it xyzzy';
    const made = await d.start(
      author!,
      { mediaId: film },
      { body: secret, containsSpoilers: true },
    );
    const res = await as(null).get(`/v1/media/${film}/discussions`);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(secret);
    const item = res.json<{ items: Array<Record<string, unknown>> }>().items[0]!;
    expect(item).not.toHaveProperty('body');
    expect(item).toMatchObject({ id: made.id, containsSpoilers: true });
    expect((await as(null).get('/v1/discussions')).body).not.toContain(secret);
  });

  it('lists a person’s discussions, following a merged address to the survivor', async () => {
    const [author] = await users(1);
    const duplicate = await works.person('Old Name');
    const survivor = await works.person('New Name');
    const slugs = await sql<{ id: string; slug: string }>(
      `SELECT id, slug FROM people WHERE id = ANY($1::uuid[])`,
      [[duplicate, survivor]],
    );
    const slugOf = (id: string) => slugs.find((row) => row.id === id)!.slug;
    const made = await d.start(author!, { personId: survivor });
    await sql(`UPDATE people SET merged_into_id = $1 WHERE id = $2`, [survivor, duplicate]);
    expect((await d.forPerson(null, slugOf(survivor))).items.map((i) => i.id)).toEqual([made.id]);
    expect((await d.forPerson(null, slugOf(duplicate))).items.map((i) => i.id)).toEqual([made.id]);
    expect((await as(null).get('/v1/people/nobody-here/discussions')).statusCode).toBe(404);
  });

  it('lists a work that does not exist as a 404', async () => {
    expect((await as(null).get(`/v1/media/${MISSING}/discussions`)).statusCode).toBe(404);
  });

  it('shows everything on the community page, narrowed by what it is about', async () => {
    const [author] = await users(1);
    const film = await works.film();
    const { series, episodes } = await works.series([2]);
    const { album } = await works.album(2);
    const person = await works.person();
    const onFilm = await d.start(author!, { mediaId: film });
    const onSeries = await d.start(author!, { mediaId: series });
    const onEpisode = await d.start(author!, { mediaId: episodes[0]![0]! });
    const onAlbum = await d.start(author!, { mediaId: album });
    const onPerson = await d.start(author!, { personId: person });
    const mine = new Set([onFilm.id, onSeries.id, onEpisode.id, onAlbum.id, onPerson.id]);
    const idsOf = async (query: string) =>
      (await d.allPages(null, `/v1/discussions${query}`, 100)).filter((id) => mine.has(id));

    expect(new Set(await idsOf(''))).toEqual(mine);
    expect(await idsOf('?kind=film')).toEqual([onFilm.id]);
    expect(new Set(await idsOf('?kind=series'))).toEqual(new Set([onSeries.id, onEpisode.id]));
    expect(await idsOf('?kind=album')).toEqual([onAlbum.id]);
    expect(await idsOf('?kind=person')).toEqual([onPerson.id]);
    expect((await as(null).get('/v1/discussions?kind=book')).statusCode).toBe(400);
    expect((await as(null).get('/v1/discussions?sort=hot')).statusCode).toBe(400);
    // Newest first, by activity by default.
    expect((await idsOf('?sort=new'))[0]).toBe(onPerson.id);
  });

  it('rejects a tampered cursor', async () => {
    const film = await works.film();
    expect((await as(null).get(`/v1/media/${film}/discussions?cursor=nonsense`)).statusCode).toBe(
      400,
    );
    const cursorForTop = Buffer.from(
      JSON.stringify({ at: new Date().toISOString(), id: MISSING }),
    ).toString('base64url');
    expect(
      (await as(null).get(`/v1/media/${film}/discussions?sort=top&cursor=${cursorForTop}`))
        .statusCode,
    ).toBe(400);
  });
});

describe('replies', () => {
  it('are comments: counted, in order, one level deep, and they bring the discussion up', async () => {
    const [author, a, b] = await users(3);
    const film = await works.film();
    const other = await d.start(author!, { mediaId: film });
    const thread = await d.start(author!, { mediaId: film });
    const first = await d.reply(a!, thread.id, 'First.');
    const second = await d.reply(b!, thread.id, 'Second.');
    const nested = await d.reply(author!, thread.id, 'To the first.', first.id);
    expect(first).toMatchObject({
      discussionId: thread.id,
      reviewId: null,
      listId: null,
      parentId: null,
    });
    expect(nested).toMatchObject({ parentId: first.id, discussionId: thread.id });

    const top = await d.repliesOf(null, thread.id);
    expect(top.items.map((i) => i.id)).toEqual([first.id, second.id]);
    expect(top.items[0]!.replyCount).toBe(1);
    const under = await as(null).get(`/v1/comments/${first.id}/replies`);
    expect(under.json<{ items: Comment[] }>().items.map((i) => i.id)).toEqual([nested.id]);

    const seen = await d.read(null, thread.id);
    expect(seen.replyCount).toBe(3);
    expect(seen.lastActivityAt > seen.createdAt).toBe(true);
    // The reply brought it above the other discussion, which has had none.
    expect((await d.forMedia(null, film)).items.map((i) => i.id)).toEqual([thread.id, other.id]);

    // Replies go under a top-level reply, never under a reply.
    const deeper = await d.replyRaw(a!, thread.id, { body: 'Too deep', parentId: nested.id });
    expect(deeper.statusCode).toBe(400);
    expect(errorOf(deeper).code).toBe('comment_too_deep');
    // And never under a reply of another discussion.
    const elsewhere = await d.start(author!, { mediaId: film });
    expect(
      (await d.replyRaw(a!, elsewhere.id, { body: 'Lost', parentId: first.id })).statusCode,
    ).toBe(404);
  });

  it('can be edited, liked and deleted; deleting moves the count but not the activity', async () => {
    const [author, a, b] = await users(3);
    const film = await works.film();
    const thread = await d.start(author!, { mediaId: film });
    const mine = await d.reply(a!, thread.id, 'Mine.');
    const before = await d.read(null, thread.id);
    expect((await as(a!).patch(`/v1/comments/${mine.id}`, { body: 'Better.' })).statusCode).toBe(
      200,
    );
    expect((await as(b!).post(`/v1/comments/${mine.id}/like`)).statusCode).toBe(200);
    expect((await d.repliesOf(null, thread.id)).items[0]).toMatchObject({
      body: 'Better.',
      likeCount: 1,
    });
    expect((await as(a!).del(`/v1/comments/${mine.id}`)).statusCode).toBe(204);
    const after = await d.read(null, thread.id);
    expect(after.replyCount).toBe(0);
    expect(after.lastActivityAt).toBe(before.lastActivityAt);
  });

  it('cannot be deleted by the discussion’s author, who does not moderate it', async () => {
    const [author, a] = await users(2);
    const film = await works.film();
    const thread = await d.start(author!, { mediaId: film });
    const theirs = await d.reply(a!, thread.id, 'Hot take.');
    expect((await as(author!).del(`/v1/comments/${theirs.id}`)).statusCode).toBe(404);
    expect((await d.repliesOf(null, thread.id)).items).toHaveLength(1);
    // (On a review, the owner can.)
    expect((await as(a!).del(`/v1/comments/${theirs.id}`)).statusCode).toBe(204);
  });

  it('need a signed-in person and an open discussion', async () => {
    const [author] = await users(1);
    const thread = await d.start(author!, { mediaId: await works.film() });
    expect((await d.replyRaw(null, thread.id, { body: 'Hi' })).statusCode).toBe(401);
    expect((await d.replyRaw(author!, MISSING, { body: 'Hi' })).statusCode).toBe(404);
    expect((await d.replyRaw(author!, thread.id, { body: '' })).statusCode).toBe(400);
    expect((await as(null).get(`/v1/discussions/${MISSING}/comments`)).statusCode).toBe(404);
  });
});

describe('locking', () => {
  it('lets its author close a discussion to new replies, and open it again', async () => {
    const [author, a] = await users(2);
    const thread = await d.start(author!, { mediaId: await works.film() });
    const earlier = await d.reply(a!, thread.id, 'Before the lock.');

    const locked = await d.lock(author!, thread.id);
    expect(locked.statusCode, locked.body).toBe(200);
    expect(locked.json<Discussion>()).toMatchObject({ locked: true, lockedByStaff: false });
    expect((await d.lock(author!, thread.id)).statusCode).toBe(200); // idempotent

    const refused = await d.replyRaw(a!, thread.id, { body: 'After.' });
    expect(refused.statusCode).toBe(409);
    expect(errorOf(refused).code).toBe('discussion_locked');
    expect((await d.replyRaw(author!, thread.id, { body: 'Even the author.' })).statusCode).toBe(
      409,
    );
    const seen = await d.read(a!, thread.id);
    expect(seen.locked).toBe(true);
    expect(seen.permissions.reply).toBe(false);

    // What is already there can still be edited, liked and deleted; votes still count.
    expect((await as(a!).patch(`/v1/comments/${earlier.id}`, { body: 'Edited.' })).statusCode).toBe(
      200,
    );
    expect((await as(author!).post(`/v1/comments/${earlier.id}/like`)).statusCode).toBe(200);
    expect((await d.vote(a!, thread.id)).statusCode).toBe(200);

    const opened = await d.unlock(author!, thread.id);
    expect(opened.json<Discussion>()).toMatchObject({ locked: false });
    expect((await d.unlock(author!, thread.id)).statusCode).toBe(200); // idempotent
    await d.reply(a!, thread.id, 'Open again.');
  });

  it('lets moderators close one for good: only they open it again', async () => {
    const [author, a, stranger] = await users(3);
    const mod = await d.staff();
    const thread = await d.start(author!, { mediaId: await works.film() });
    expect((await d.lock(stranger!, thread.id)).statusCode).toBe(404);
    expect((await d.unlock(stranger!, thread.id)).statusCode).toBe(404);
    expect((await d.lock(null, thread.id)).statusCode).toBe(401);

    const locked = await d.lock(mod, thread.id);
    expect(locked.json<Discussion>()).toMatchObject({ locked: true, lockedByStaff: true });
    const refused = await d.unlock(author!, thread.id);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).code).toBe('locked_by_staff');
    expect((await d.replyRaw(a!, thread.id, { body: 'No.' })).statusCode).toBe(409);
    expect((await d.read(author!, thread.id)).permissions.lock).toBe(false);

    expect((await d.unlock(mod, thread.id)).statusCode).toBe(200);
    await d.reply(a!, thread.id, 'Yes.');
    // A moderator's lock and unlock are in the audit trail.
    const audit = await sql<{ action: string }>(
      `SELECT action FROM audit_log WHERE entity_type = 'discussion' AND entity_id = $1 ORDER BY created_at`,
      [thread.id],
    );
    expect(audit.map((row) => row.action)).toEqual(['discussion.lock', 'discussion.unlock']);
  });

  it('turns an author’s lock into a moderators’ lock when a moderator steps in', async () => {
    const [author] = await users(1);
    const mod = await d.staff();
    const thread = await d.start(author!, { mediaId: await works.film() });
    await d.lock(author!, thread.id);
    const upgraded = await d.lock(mod, thread.id);
    expect(upgraded.json<Discussion>().lockedByStaff).toBe(true);
    expect((await d.unlock(author!, thread.id)).statusCode).toBe(403);
  });

  it('treats a moderator’s own discussion as an author’s', async () => {
    const mod = await d.staff();
    const thread = await d.start(mod, { mediaId: await works.film() });
    const locked = await d.lock(mod, thread.id);
    expect(locked.json<Discussion>().lockedByStaff).toBe(false);
  });
});

describe('replies and tools at the same moment', () => {
  it('never fail, deadlock or slip into a lock: each reply is accepted or refused cleanly', async () => {
    const [author, ...talkers] = await users(7);
    const mod = await d.staff();
    for (let round = 0; round < 4; round += 1) {
      const thread = await d.start(author!, { mediaId: await works.film() });
      const parent = await d.reply(talkers[0]!, thread.id, 'The parent.');
      const outcomes = await Promise.all(
        [
          ...talkers.map((talker, n) =>
            d.replyRaw(talker, thread.id, { body: `Reply ${n}`, parentId: parent.id }),
          ),
          d.act(mod, { action: 'hide', entityType: 'comment', entityId: parent.id }),
          d.lock(mod, thread.id),
          d.vote(talkers[1]!, thread.id),
          d
            .act(mod, { action: 'restore', entityType: 'comment', entityId: parent.id })
            .catch(() => null),
        ].map((promise) =>
          Promise.resolve(promise).then(
            (value) => value,
            (error) => ({ statusCode: -1, body: String(error) }),
          ),
        ),
      );
      const statuses = outcomes
        .filter(
          (value): value is { statusCode: number; body: string } =>
            !!value && typeof (value as { statusCode?: number }).statusCode === 'number',
        )
        .map((value) => value.statusCode);
      // Replies: created, refused because it is closed, or the parent was hidden meanwhile; nothing else.
      for (const status of statuses) expect([200, 201, 404, 409, -1]).toContain(status);
      expect(statuses.filter((status) => status >= 500)).toEqual([]);
      // Once the lock is in, no reply gets in afterwards.
      const after = await d.replyRaw(talkers[2]!, thread.id, { body: 'Too late' });
      expect(after.statusCode).toBe(409);
      // And the count says what is there.
      const shown = await sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM comments WHERE discussion_id = $1 AND deleted_at IS NULL AND moderation_state = 'visible'`,
        [thread.id],
      );
      expect((await d.column(thread.id, 'reply_count')) as number).toBe(shown[0]!.n);
    }
  });
});

describe('pinning', () => {
  it('is for moderators, three at most per work, and is undone by unpinning', async () => {
    const [author, stranger] = await users(2);
    const mod = await d.staff();
    const film = await works.film();
    const made: string[] = [];
    for (let n = 0; n < 4; n += 1) made.push((await d.start(author!, { mediaId: film })).id);

    expect((await d.pin(author!, made[0]!)).statusCode).toBe(403);
    expect((await d.pin(stranger!, made[0]!)).statusCode).toBe(403);
    expect((await d.pin(null, made[0]!)).statusCode).toBe(401);
    for (const id of made.slice(0, 3)) {
      const res = await d.pin(mod, id);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<Discussion>().pinned).toBe(true);
    }
    expect((await d.pin(mod, made[0]!)).statusCode).toBe(200); // idempotent
    const over = await d.pin(mod, made[3]!);
    expect(over.statusCode).toBe(409);
    expect(errorOf(over).code).toBe('pin_limit');
    // The limit is per work.
    const elsewhere = await d.start(author!, { mediaId: await works.film() });
    expect((await d.pin(mod, elsewhere.id)).statusCode).toBe(200);

    expect((await d.unpin(mod, made[0]!)).json<Discussion>().pinned).toBe(false);
    expect((await d.unpin(mod, made[0]!)).statusCode).toBe(200); // idempotent
    expect((await d.pin(mod, made[3]!)).statusCode).toBe(200);
    expect((await d.pin(mod, MISSING)).statusCode).toBe(404);

    const audit = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'discussion.%pin' AND entity_type = 'discussion'`,
    );
    expect(audit[0]!.n).toBeGreaterThanOrEqual(6);
  });

  it('gives moderators the permission to pin and lock on every discussion', async () => {
    const [author] = await users(1);
    const mod = await d.staff();
    const thread = await d.start(author!, { mediaId: await works.film() });
    expect((await d.read(mod, thread.id)).permissions).toMatchObject({
      pin: true,
      lock: true,
      edit: false,
      delete: false,
    });
  });
});

describe('votes', () => {
  it('are one per person, idempotent, taken back, and not for your own', async () => {
    const [author, a, b] = await users(3);
    const thread = await d.start(author!, { mediaId: await works.film() });
    const first = await d.vote(a!, thread.id);
    expect(first.json()).toEqual({ voted: true, voteCount: 1 });
    expect((await d.vote(a!, thread.id)).json()).toEqual({ voted: true, voteCount: 1 });
    expect((await d.vote(b!, thread.id)).json()).toEqual({ voted: true, voteCount: 2 });
    expect((await d.read(a!, thread.id)).votedByMe).toBe(true);
    expect((await d.read(null, thread.id)).votedByMe).toBe(false);

    const own = await d.vote(author!, thread.id);
    expect(own.statusCode).toBe(400);
    expect(errorOf(own).code).toBe('own_content');
    expect((await d.vote(null, thread.id)).statusCode).toBe(401);
    expect((await d.vote(a!, MISSING)).statusCode).toBe(404);

    expect((await d.unvote(a!, thread.id)).json()).toEqual({ voted: false, voteCount: 1 });
    expect((await d.unvote(a!, thread.id)).json()).toEqual({ voted: false, voteCount: 1 });
    expect((await d.unvote(a!, MISSING)).statusCode).toBe(404);
    expect((await d.read(null, thread.id)).voteCount).toBe(1);
  });

  it('count correctly when many people vote at once', async () => {
    const author = (await users(1))[0]!;
    const voters = await users(8);
    const thread = await d.start(author, { mediaId: await works.film() });
    await Promise.all(
      voters.flatMap((voter) => [d.vote(voter, thread.id), d.vote(voter, thread.id)]),
    );
    expect((await d.read(null, thread.id)).voteCount).toBe(8);
    const rows = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM discussion_votes WHERE discussion_id = $1`,
      [thread.id],
    );
    expect(rows[0]!.n).toBe(8);
    await Promise.all(voters.map((voter) => d.unvote(voter, thread.id)));
    expect((await d.read(null, thread.id)).voteCount).toBe(0);
  });
});

describe('editing and deleting', () => {
  it('lets the author change the title and text, and says it was edited', async () => {
    const [author, other] = await users(2);
    const thread = await d.start(
      author!,
      { mediaId: await works.film() },
      { title: 'Old', body: 'Old text' },
    );
    const same = await as(author!).patch(`/v1/discussions/${thread.id}`, { title: 'Old' });
    expect(same.statusCode, same.body).toBe(200);
    expect(same.json<Discussion>().editedAt).toBeNull();

    const changed = await as(author!).patch(`/v1/discussions/${thread.id}`, {
      title: ' New ',
      body: 'New text',
    });
    expect(changed.json<Discussion>()).toMatchObject({ title: 'New', body: 'New text' });
    expect(changed.json<Discussion>().editedAt).not.toBeNull();

    const cleared = await as(author!).patch(`/v1/discussions/${thread.id}`, { body: '' });
    expect(cleared.json<Discussion>().body).toBe('');

    expect((await as(author!).patch(`/v1/discussions/${thread.id}`, {})).statusCode).toBe(400);
    expect(
      (await as(author!).patch(`/v1/discussions/${thread.id}`, { title: '' })).statusCode,
    ).toBe(400);
    expect(
      (await as(other!).patch(`/v1/discussions/${thread.id}`, { title: 'Mine now' })).statusCode,
    ).toBe(404);
    expect((await as(null).patch(`/v1/discussions/${thread.id}`, { title: 'x' })).statusCode).toBe(
      401,
    );
  });

  it('keeps the subject fixed', async () => {
    const [author] = await users(1);
    const thread = await d.start(author!, { mediaId: await works.film() });
    const res = await as(author!).patch(`/v1/discussions/${thread.id}`, {
      mediaId: await works.film(),
    });
    expect(res.statusCode).toBe(400);
  });

  it('erases the text at once when the author deletes it, and the replies with it', async () => {
    const [author, a] = await users(2);
    const film = await works.film();
    const secret = 'plain words qwerty';
    const thread = await d.start(author!, { mediaId: film }, { body: secret });
    const written = await d.reply(a!, thread.id, 'A reply.');
    expect((await as(a!).del(`/v1/discussions/${thread.id}`)).statusCode).toBe(404);
    expect((await as(author!).del(`/v1/discussions/${thread.id}`)).statusCode).toBe(204);

    for (const viewer of [null, author, a]) {
      expect((await d.readRaw(viewer ?? null, thread.id)).statusCode).toBe(404);
      expect(
        (await as(viewer ?? null).get(`/v1/discussions/${thread.id}/comments`)).statusCode,
      ).toBe(404);
    }
    expect((await d.forMedia(null, film)).items).toEqual([]);
    expect((await d.replyRaw(a!, thread.id, { body: 'Late' })).statusCode).toBe(404);
    expect((await as(a!).post(`/v1/comments/${written.id}/like`)).statusCode).toBe(404);
    const row = await sql<{ title: string; body: string }>(
      `SELECT title, body FROM discussions WHERE id = $1`,
      [thread.id],
    );
    expect(row[0]).toEqual({ title: '', body: '' });
    expect((await as(author!).del(`/v1/discussions/${thread.id}`)).statusCode).toBe(404);
  });

  it('removes tombstones after a month, with their replies and votes', async () => {
    const [author, a] = await users(2);
    const thread = await d.start(author!, { mediaId: await works.film() });
    await d.reply(a!, thread.id, 'Bye.');
    await d.vote(a!, thread.id);
    await as(author!).del(`/v1/discussions/${thread.id}`);
    expect((await ctx().app.services.discussions.maintain()).purged).toBe(0);
    await sql(`UPDATE discussions SET deleted_at = now() - interval '31 days' WHERE id = $1`, [
      thread.id,
    ]);
    expect((await ctx().app.services.discussions.maintain()).purged).toBe(1);
    expect(await sql(`SELECT 1 FROM discussions WHERE id = $1`, [thread.id])).toEqual([]);
    expect(await sql(`SELECT 1 FROM comments WHERE discussion_id = $1`, [thread.id])).toEqual([]);
    expect(
      await sql(`SELECT 1 FROM discussion_votes WHERE discussion_id = $1`, [thread.id]),
    ).toEqual([]);
  });
});

describe('what people are told', () => {
  const notificationsOf = async (user: Awaited<ReturnType<typeof users>>[number]) =>
    (await d.items(user)) as Notification[];

  it('tells the author of a reply, the author of a reply replied to, and nobody twice', async () => {
    const [author, a, b] = await users(3);
    const thread = await d.start(
      author!,
      { mediaId: await works.film() },
      { title: 'Ending explained' },
    );
    const first = await d.reply(a!, thread.id, 'My theory.');
    await d.reply(b!, thread.id, 'Counter-theory.', first.id);
    await d.reply(author!, thread.id, 'Thanks, both.');

    const theirs = await notificationsOf(author!);
    expect(theirs.map((n) => n.type).sort()).toEqual(['comment', 'comment']);
    const card = theirs[0] as Extract<Notification, { type: 'comment' }>;
    expect(card.comment.on).toMatchObject({
      kind: 'discussion',
      discussion: { id: thread.id, title: 'Ending explained', author: { id: author!.id } },
    });
    expect(card.comment.excerpt).not.toBeNull();

    const firstsAuthor = await notificationsOf(a!);
    expect(firstsAuthor.map((n) => n.type)).toEqual(['reply']);
    expect(await notificationsOf(b!)).toEqual([]);
  });

  it('tells the people named with @ in a discussion or a reply', async () => {
    const [author, named, other] = await users(3);
    const thread = await d.start(
      author!,
      { mediaId: await works.film() },
      { body: `What do you think, @${named!.username}?` },
    );
    const told = await notificationsOf(named!);
    expect(told.map((n) => n.type)).toEqual(['mention']);
    const mention = told[0] as Extract<Notification, { type: 'mention' }>;
    expect(mention.in).toMatchObject({ kind: 'discussion', discussion: { id: thread.id } });

    // An edit tells only the people it adds.
    await as(author!).patch(`/v1/discussions/${thread.id}`, {
      body: `What do you think, @${named!.username} and @${other!.username}?`,
    });
    expect((await notificationsOf(named!)).length).toBe(1);
    expect((await notificationsOf(other!)).map((n) => n.type)).toEqual(['mention']);

    await d.reply(other!, thread.id, `Ask @${named!.username}.`);
    expect((await notificationsOf(named!)).map((n) => n.type).sort()).toEqual([
      'mention',
      'mention',
    ]);
  });

  it('forgets them when the discussion goes, and hides a reply notice once it is deleted', async () => {
    const [author, a, named] = await users(3);
    const thread = await d.start(
      author!,
      { mediaId: await works.film() },
      { body: `Hi @${named!.username}` },
    );
    await d.reply(a!, thread.id, 'A reply.');
    expect((await notificationsOf(named!)).length).toBe(1);
    expect((await notificationsOf(author!)).length).toBe(1);
    await as(author!).del(`/v1/discussions/${thread.id}`);
    expect(await notificationsOf(named!)).toEqual([]);
    expect(await notificationsOf(author!)).toEqual([]);
  });

  it('respects the preferences for comments, replies and mentions', async () => {
    const [author, a] = await users(2);
    expect(
      (
        await as(author!).patch('/v1/me/notification-preferences', {
          items: [{ type: 'comment', inApp: false }],
        })
      ).statusCode,
    ).toBe(200);
    const thread = await d.start(author!, { mediaId: await works.film() });
    await d.reply(a!, thread.id, 'Quiet.');
    expect(await notificationsOf(author!)).toEqual([]);
  });
});

describe('counters', () => {
  it('are repaired by the nightly job', async () => {
    const [author, a, b] = await users(3);
    const thread = await d.start(author!, { mediaId: await works.film() });
    await d.vote(a!, thread.id);
    await d.reply(a!, thread.id, 'One.');
    await d.reply(b!, thread.id, 'Two.');
    await sql(`UPDATE discussions SET vote_count = 40, reply_count = 0 WHERE id = $1`, [thread.id]);
    const result = await ctx().app.services.discussions.maintain();
    expect(result.repaired).toBeGreaterThanOrEqual(2);
    expect(await d.column(thread.id, 'vote_count')).toBe(1);
    expect(await d.column(thread.id, 'reply_count')).toBe(2);
    expect((await ctx().app.services.discussions.maintain()).repaired).toBe(0);
  });

  it('leave other people’s discussions when an account is erased', async () => {
    const [author, leaver] = await users(2);
    const thread = await d.start(author!, { mediaId: await works.film() });
    const mine = await d.start(leaver!, { mediaId: await works.film() });
    await d.vote(leaver!, thread.id);
    await d.reply(leaver!, thread.id, 'Going away.');
    await d.reply(author!, mine.id, 'A reply to the leaver.');
    expect(await d.column(thread.id, 'vote_count')).toBe(1);
    expect(await d.column(thread.id, 'reply_count')).toBe(1);

    await sql(
      `UPDATE users SET status = 'deactivated', deletion_requested_at = now() - interval '40 days' WHERE id = $1`,
      [leaver!.id],
    );
    expect(await ctx().app.services.users.purgeDueAccounts()).toBe(1);
    expect(await d.column(thread.id, 'vote_count')).toBe(0);
    expect(await d.column(thread.id, 'reply_count')).toBe(0);
    // Their own discussion, and the replies under it, are gone.
    expect(await sql(`SELECT 1 FROM discussions WHERE id = $1`, [mine.id])).toEqual([]);
    expect(await sql(`SELECT 1 FROM comments WHERE discussion_id = $1`, [mine.id])).toEqual([]);
    expect((await d.readRaw(null, thread.id)).statusCode).toBe(200);
  });
});

describe('catalog merges', () => {
  it('move discussions to the work and the person that survive', async () => {
    const [author] = await users(1);
    const admin = await d.staff('admin');
    const survivor = await works.film();
    const duplicate = await works.film();
    const onDuplicate = await d.start(author!, { mediaId: duplicate });
    const preview = await as(admin).get(
      `/v1/admin/catalog/media/preview?fromId=${duplicate}&intoId=${survivor}`,
    );
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json<{ counts: { discussions: number } }>().counts.discussions).toBe(1);
    const merged = await as(admin).post('/v1/admin/catalog/media/merge', {
      fromId: duplicate,
      intoId: survivor,
    });
    expect(merged.statusCode, merged.body).toBe(200);
    expect((await d.forMedia(null, survivor)).items.map((i) => i.id)).toEqual([onDuplicate.id]);
    expect((await d.read(null, onDuplicate.id)).subject).toMatchObject({
      kind: 'media',
      media: { id: survivor },
    });

    const personSurvivor = await works.person();
    const personDuplicate = await works.person();
    const onPerson = await d.start(author!, { personId: personDuplicate });
    const mergedPeople = await as(admin).post('/v1/admin/catalog/person/merge', {
      fromId: personDuplicate,
      intoId: personSurvivor,
    });
    expect(mergedPeople.statusCode, mergedPeople.body).toBe(200);
    expect((await d.read(null, onPerson.id)).subject).toMatchObject({
      kind: 'person',
      person: { id: personSurvivor },
    });
  });

  it('move a spoiler scope on a season to the matching season of the survivor', async () => {
    const [author] = await users(1);
    const admin = await d.staff('admin');
    const from = await works.series([2, 2]);
    const into = await works.series([2, 2]);
    const thread = await d.start(
      author!,
      { mediaId: from.series },
      { containsSpoilers: true, spoilerThroughMediaId: from.seasons[0]! },
    );
    const merged = await as(admin).post('/v1/admin/catalog/media/merge', {
      fromId: from.series,
      intoId: into.series,
    });
    expect(merged.statusCode, merged.body).toBe(200);
    const seen = await d.read(author!, thread.id);
    expect(seen.subject).toMatchObject({ kind: 'media', media: { id: into.series } });
    // The duplicate's first season matched the survivor's first season, which now carries the scope.
    expect(seen.spoilerThrough?.id).toBe(into.seasons[0]!);
  });
});
