import type { DiaryCreated, DiaryEntry, MediaState, MediaStats, Page } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const stateOf = async (user: SignedUpUser, id: string) =>
  (await as(user).get(`/v1/me/media/${id}`)).json<MediaState>();
const statsOf = async (id: string) =>
  (await as(null).get(`/v1/media/${id}/stats`)).json<MediaStats>();
const errorOf = (res: { json: () => unknown }) =>
  (res.json() as { error: { code: string; details?: { fields?: Array<{ path: string }> } } }).error;

async function log(user: SignedUpUser, body: Record<string, unknown>) {
  const res = await as(user).post('/v1/me/diary', body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<DiaryCreated>();
}

const diaryOf = async (owner: SignedUpUser, viewer: SignedUpUser | null, query = '') => {
  const res = await as(viewer).get(`/v1/users/${owner.username}/diary${query}`);
  return {
    status: res.statusCode,
    page: res.statusCode === 200 ? res.json<Page<DiaryEntry>>() : null,
  };
};

describe('logging', () => {
  it('logs a watch for today, marks the work completed and counts it', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const { entry, state } = await log(user, { mediaId: film });
    expect(entry).toMatchObject({
      consumedOn: today(),
      isRepeat: false,
      rating: null,
      liked: false,
      note: null,
      media: { id: film, kind: 'film' },
    });
    expect(state).toMatchObject({
      status: 'completed',
      completionCount: 1,
      firstCompletedOn: today(),
      lastCompletedOn: today(),
    });
    expect((await statsOf(film)).completedCount).toBe(1);
  });

  it('treats a second entry as a rewatch and counts every entry', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await log(user, { mediaId: film, consumedOn: '2024-03-01' });
    const second = await log(user, { mediaId: film, consumedOn: '2025-05-05' });
    expect(second.entry.isRepeat).toBe(true);
    expect(second.state).toMatchObject({
      completionCount: 2,
      firstCompletedOn: '2024-03-01',
      lastCompletedOn: '2025-05-05',
    });
    // Backfilling an older viewing that is explicitly not a rewatch is allowed too.
    const third = await log(user, { mediaId: film, consumedOn: '2010-01-01', isRepeat: false });
    expect(third.entry.isRepeat).toBe(false);
    expect(third.state).toMatchObject({ completionCount: 3, firstCompletedOn: '2010-01-01' });
    expect((await statsOf(film)).completedCount).toBe(1); // one person, however often
  });

  it('applies a rating and like, keeps them when absent, and clears with null', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    let created = await log(user, {
      mediaId: film,
      rating: 80,
      liked: true,
      note: 'Loved the ending',
    });
    expect(created.entry).toMatchObject({ rating: 80, liked: true, note: 'Loved the ending' });
    expect(created.state).toMatchObject({ rating: 80, liked: true });
    expect(await statsOf(film)).toMatchObject({ ratingCount: 1, likeCount: 1 });

    created = await log(user, { mediaId: film }); // absent: your rating and like stand
    expect(created.entry).toMatchObject({ rating: 80, liked: true });
    expect(created.state).toMatchObject({ rating: 80, liked: true });

    created = await log(user, { mediaId: film, rating: 40, liked: false });
    expect(created.entry).toMatchObject({ rating: 40, liked: false });
    expect(await statsOf(film)).toMatchObject({ ratingCount: 1, ratingAverage: 2, likeCount: 0 });

    created = await log(user, { mediaId: film, rating: null });
    expect(created.entry.rating).toBeNull();
    expect(created.state.rating).toBeNull();
    expect(await statsOf(film)).toMatchObject({ ratingCount: 0 });
  });

  it('records the rating at the time, and later changes do not rewrite history', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const { entry } = await log(user, { mediaId: film, rating: 100 });
    await as(user).put(`/v1/me/media/${film}`, { rating: 20 });
    const { page } = await diaryOf(user, user);
    expect(page!.items[0]).toMatchObject({ id: entry.id, rating: 100 });
    expect((await stateOf(user, film)).rating).toBe(20);
  });

  it('accepts dates up to tomorrow (time zones) but not later, earlier than 1900, or malformed', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    expect(
      (await as(user).post('/v1/me/diary', { mediaId: film, consumedOn: daysFromToday(1) }))
        .statusCode,
    ).toBe(201);
    for (const consumedOn of [
      daysFromToday(2),
      '1899-12-31',
      '2024-02-30',
      '03/04/2024',
      'yesterday',
    ]) {
      const res = await as(user).post('/v1/me/diary', { mediaId: film, consumedOn });
      expect(res.statusCode, consumedOn).toBe(400);
    }
    expect(
      (await as(user).post('/v1/me/diary', { mediaId: film, consumedOn: '1900-01-01' })).statusCode,
    ).toBe(201);
  });

  it('validates the rest of the input', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const bad: Array<Record<string, unknown>> = [
      { mediaId: 'not-a-uuid' },
      { mediaId: film, rating: 75 },
      { mediaId: film, note: 'x'.repeat(501) },
      { mediaId: film, note: 'bell\u0007' },
      { mediaId: film, unknown: true },
      { mediaId: film, isRepeat: 'yes' },
    ];
    for (const body of bad) {
      expect((await as(user).post('/v1/me/diary', body)).statusCode, JSON.stringify(body)).toBe(
        400,
      );
    }
    expect(
      (await as(user).post('/v1/me/diary', { mediaId: '00000000-0000-7000-8000-000000000000' }))
        .statusCode,
    ).toBe(404);
    expect((await as(null).post('/v1/me/diary', { mediaId: film })).statusCode).toBe(401);
    expect((await sql('SELECT 1 FROM diary_entries WHERE user_id = $1', [user.id])).length).toBe(0);
    // A note of 500 characters and one with line breaks are fine; blank means none.
    const long = await log(user, { mediaId: film, note: 'x'.repeat(500) });
    expect(long.entry.note).toHaveLength(500);
    const multi = await log(user, { mediaId: film, note: 'one\r\n\r\n\r\n\r\ntwo' });
    expect(multi.entry.note).toBe('one\n\ntwo');
    expect((await log(user, { mediaId: film, note: '   ' })).entry.note).toBeNull();
  });

  it('logs albums and tracks (listen), episodes (rolling up), and whole series', async () => {
    const user = await signup(ctx().app);
    const { album, tracks } = await works.album();
    const listened = await log(user, { mediaId: tracks[0], liked: true });
    expect(listened.state).toMatchObject({
      kind: 'track',
      verb: 'listen',
      status: 'completed',
      liked: true,
    });
    expect((await log(user, { mediaId: album })).state.status).toBe('completed');

    const s = await works.series([3, 3]);
    const episode = await log(user, { mediaId: s.episodes[0]![0] });
    expect(episode.state).toMatchObject({ kind: 'episode', status: 'completed' });
    expect(await stateOf(user, s.series)).toMatchObject({
      status: 'in_progress',
      progress: { completed: 1, total: 6 },
    });

    const all = await log(user, { mediaId: s.series });
    expect(all.state).toMatchObject({ status: 'completed', progress: { completed: 6, total: 6 } });
    expect(await stateOf(user, s.seasons[1]!)).toMatchObject({ status: 'completed' });
    expect(await ctx().app.services.tracking.reconcile()).toMatchObject({ stats: 0, progress: 0 });
  });

  it('takes the work off the backlog', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await as(user).post('/v1/me/backlog', { mediaId: film });
    const { state } = await log(user, { mediaId: film });
    expect(state.inBacklog).toBe(false);
    expect((await statsOf(film)).backlogCount).toBe(0);
  });
});

describe('listing', () => {
  async function filled() {
    const user = await signup(ctx().app);
    const [filmA, filmB, albumWork] = [
      await works.film(),
      await works.film(),
      (await works.album()).album,
    ];
    const entries = [
      await log(user, { mediaId: filmA, consumedOn: '2024-01-05', rating: 80 }),
      await log(user, { mediaId: filmB, consumedOn: '2024-01-05' }),
      await log(user, { mediaId: albumWork, consumedOn: '2023-12-31' }),
      await log(user, { mediaId: filmA, consumedOn: '2022-06-01' }),
    ].map((created) => created.entry);
    return { user, entries };
  }

  it('is newest first (ties: logged later first), anonymous-readable, with ratings for a public diary', async () => {
    const { user, entries } = await filled();
    const { status, page } = await diaryOf(user, null);
    expect(status).toBe(200);
    expect(page!.items.map((e) => e.id)).toEqual([
      entries[1]!.id,
      entries[0]!.id,
      entries[2]!.id,
      entries[3]!.id,
    ]);
    expect(page!.items[1]).toMatchObject({ rating: 80, liked: false, consumedOn: '2024-01-05' });
    expect(page!.items[0]!.media).toMatchObject({ kind: 'film', address: { kind: 'film' } });
  });

  it('pages with a cursor and never repeats or skips an entry', async () => {
    const { user, entries } = await filled();
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const { page } = await diaryOf(user, null, `?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page!.items.map((e) => e.id));
      cursor = page!.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(4);
    expect(new Set(seen).size).toBe(4);
    expect(seen).toEqual([entries[1]!.id, entries[0]!.id, entries[2]!.id, entries[3]!.id]);
    expect((await diaryOf(user, null, '?cursor=garbage')).status).toBe(400);
    const forged = Buffer.from(JSON.stringify({ on: "2024-01-01'; --", id: 'x' })).toString(
      'base64url',
    );
    expect((await diaryOf(user, null, `?cursor=${forged}`)).status).toBe(400);
  });

  it('filters by kind and by year', async () => {
    const { user } = await filled();
    expect((await diaryOf(user, null, '?kind=film')).page!.items).toHaveLength(3);
    expect((await diaryOf(user, null, '?kind=album')).page!.items).toHaveLength(1);
    expect((await diaryOf(user, null, '?kind=series')).page!.items).toHaveLength(0);
    expect((await diaryOf(user, null, '?year=2024')).page!.items).toHaveLength(2);
    expect((await diaryOf(user, null, '?year=2023')).page!.items).toHaveLength(1);
    expect((await diaryOf(user, null, '?year=2022&kind=film')).page!.items).toHaveLength(1);
    expect((await diaryOf(user, null, '?year=1800')).status).toBe(400);
    expect((await diaryOf(user, null, '?kind=book')).status).toBe(400);
  });

  it('leaves out works that have become hidden', async () => {
    const { user, entries } = await filled();
    await sql('UPDATE media SET is_adult = true WHERE id = $1', [entries[2]!.media.id]);
    const { page } = await diaryOf(user, null);
    expect(page!.items.map((e) => e.id)).toEqual([entries[1]!.id, entries[0]!.id, entries[3]!.id]);
  });

  it('is private to the owner until shared, and a hidden diary does not exist (404)', async () => {
    const [owner, stranger, follower] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await log(owner, { mediaId: await works.film(), rating: 60 });
    await as(follower).post(`/v1/users/${owner.username}/follow`);

    expect((await diaryOf(owner, stranger)).status).toBe(200);

    await as(owner).patch('/v1/me/settings', { diaryVisibility: 'followers' });
    expect((await diaryOf(owner, null)).status).toBe(404);
    expect((await diaryOf(owner, stranger)).status).toBe(404);
    expect((await diaryOf(owner, follower)).status).toBe(200);
    expect((await diaryOf(owner, owner)).status).toBe(200);

    await as(owner).patch('/v1/me/settings', { diaryVisibility: 'private' });
    expect((await diaryOf(owner, follower)).status).toBe(404);
    expect((await diaryOf(owner, owner)).status).toBe(200);
    expect((await diaryOf({ ...owner, username: 'nobody_here' }, null)).status).toBe(404);
  });

  it('hides ratings and likes, not the diary, when only ratings are private', async () => {
    const [owner, stranger] = [await signup(ctx().app), await signup(ctx().app)];
    await log(owner, { mediaId: await works.film(), rating: 90, liked: true, note: 'Superb' });
    await as(owner).patch('/v1/me/settings', { ratingsVisibility: 'private' });

    const seen = (await diaryOf(owner, stranger)).page!.items[0]!;
    expect(seen).toMatchObject({ rating: null, liked: null, note: 'Superb' });
    const own = (await diaryOf(owner, owner)).page!.items[0]!;
    expect(own).toMatchObject({ rating: 90, liked: true });
    expect((await diaryOf(owner, null)).page!.items[0]).toMatchObject({
      rating: null,
      liked: null,
    });
  });

  it('is capped for private accounts and hidden by blocks', async () => {
    const [owner, stranger, follower, blocked] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await log(owner, { mediaId: await works.film() });
    await as(follower).post(`/v1/users/${owner.username}/follow`);

    await as(owner).patch('/v1/me/settings', { requireFollowApproval: true });
    expect((await diaryOf(owner, stranger)).status).toBe(404);
    expect((await diaryOf(owner, follower)).status).toBe(200);

    await as(owner).patch('/v1/me/settings', { requireFollowApproval: false });
    await as(owner).post(`/v1/users/${blocked.username}/block`);
    expect((await diaryOf(owner, blocked)).status).toBe(404);
    // A viewer who blocked the owner does not see their diary either.
    await as(stranger).post(`/v1/users/${owner.username}/block`);
    expect((await diaryOf(owner, stranger)).status).toBe(404);
  });
});

describe('editing and deleting', () => {
  it('edits date, rewatch flag, note and the recorded rating — not your current rating', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const { entry } = await log(user, {
      mediaId: film,
      consumedOn: '2024-04-04',
      rating: 70,
      note: 'ok',
    });

    const res = await as(user).patch(`/v1/me/diary/${entry.id}`, {
      consumedOn: '2024-02-02',
      isRepeat: true,
      note: 'Better the second time',
      rating: 100,
      liked: true,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<DiaryEntry>()).toMatchObject({
      id: entry.id,
      consumedOn: '2024-02-02',
      isRepeat: true,
      note: 'Better the second time',
      rating: 100,
      liked: true,
    });
    expect(await stateOf(user, film)).toMatchObject({
      rating: 70,
      liked: false,
      firstCompletedOn: '2024-02-02',
      lastCompletedOn: '2024-02-02',
    });

    const cleared = await as(user).patch(`/v1/me/diary/${entry.id}`, { note: '', rating: null });
    expect(cleared.json<DiaryEntry>()).toMatchObject({ note: null, rating: null });
  });

  it('validates edits', async () => {
    const user = await signup(ctx().app);
    const { entry } = await log(user, { mediaId: await works.film() });
    for (const body of [
      {},
      { consumedOn: daysFromToday(3) },
      { note: 'x'.repeat(501) },
      { rating: 33 },
      { mediaId: 'x' },
    ]) {
      expect(
        (await as(user).patch(`/v1/me/diary/${entry.id}`, body)).statusCode,
        JSON.stringify(body),
      ).toBe(400);
    }
    expect((await as(null).patch(`/v1/me/diary/${entry.id}`, { note: 'x' })).statusCode).toBe(401);
  });

  it('keeps other people’s entries out of reach (404, and nothing changes)', async () => {
    const [owner, other] = [await signup(ctx().app), await signup(ctx().app)];
    const { entry } = await log(owner, { mediaId: await works.film(), note: 'mine' });
    expect((await as(other).patch(`/v1/me/diary/${entry.id}`, { note: 'hacked' })).statusCode).toBe(
      404,
    );
    expect((await as(other).del(`/v1/me/diary/${entry.id}`)).statusCode).toBe(404);
    expect(
      (await as(owner).patch('/v1/me/diary/00000000-0000-7000-8000-000000000000', { note: 'x' }))
        .statusCode,
    ).toBe(404);
    expect((await diaryOf(owner, owner)).page!.items[0]).toMatchObject({
      id: entry.id,
      note: 'mine',
    });
  });

  it('deleting an entry keeps the work watched and recounts completions', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const first = await log(user, { mediaId: film, consumedOn: '2020-01-01' });
    const second = await log(user, { mediaId: film, consumedOn: '2021-01-01' });
    expect(second.state.completionCount).toBe(2);

    expect((await as(user).del(`/v1/me/diary/${second.entry.id}`)).statusCode).toBe(204);
    expect(await stateOf(user, film)).toMatchObject({
      status: 'completed',
      completionCount: 1,
      firstCompletedOn: '2020-01-01',
      lastCompletedOn: '2020-01-01',
    });
    expect((await as(user).del(`/v1/me/diary/${first.entry.id}`)).statusCode).toBe(204);
    expect(await stateOf(user, film)).toMatchObject({
      status: 'completed',
      completionCount: 1,
      firstCompletedOn: null,
      lastCompletedOn: null,
    });
    expect((await as(user).del(`/v1/me/diary/${first.entry.id}`)).statusCode).toBe(404);
    expect((await diaryOf(user, user)).page!.items).toHaveLength(0);
  });

  it('keeps the history when the status is cleared, and re-completing restores the count', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await log(user, { mediaId: film });
    await log(user, { mediaId: film });
    await as(user).put(`/v1/me/media/${film}`, { status: null });
    expect((await diaryOf(user, user)).page!.items).toHaveLength(2);
    expect((await stateOf(user, film)).status).toBeNull();
    await as(user).put(`/v1/me/media/${film}`, { status: 'completed' });
    expect((await stateOf(user, film)).completionCount).toBe(2);
  });
});

describe('erasure', () => {
  it('removes a purged account’s diary with it', async () => {
    const user = await signup(ctx().app);
    await log(user, { mediaId: await works.film() });
    await as(user).post('/v1/me/delete', { password: user.password });
    await sql(`UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`, [
      user.id,
    ]);
    await ctx().app.services.users.purgeDueAccounts();
    expect(await sql('SELECT 1 FROM diary_entries WHERE user_id = $1', [user.id])).toHaveLength(0);
  });
});

describe('error shape', () => {
  it('reports the field for a bad date', async () => {
    const user = await signup(ctx().app);
    const res = await as(user).post('/v1/me/diary', {
      mediaId: await works.film(),
      consumedOn: daysFromToday(10),
    });
    expect(errorOf(res).code).toBe('validation_failed');
    expect(errorOf(res).details?.fields?.[0]?.path).toBe('body.consumedOn');
  });
});
