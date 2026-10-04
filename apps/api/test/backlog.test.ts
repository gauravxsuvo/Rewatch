import {
  BACKLOG_MAX_ITEMS,
  type BacklogItem,
  type MediaStats,
  type Page,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { evenKeys } from '../src/lib/fractional-index';
import { trackingRepository } from '../src/modules/tracking/repository';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

const MISSING = '00000000-0000-7000-8000-000000000000';
const statsOf = async (id: string) =>
  (await as(null).get(`/v1/media/${id}/stats`)).json<MediaStats>();
const errorCode = (res: { json: () => unknown }) =>
  (res.json() as { error: { code: string } }).error.code;

async function backlogOf(
  owner: SignedUpUser,
  viewer: SignedUpUser | null = owner,
  query = '',
): Promise<{ status: number; page: Page<BacklogItem> | null; ids: string[] }> {
  const res = await as(viewer).get(`/v1/users/${owner.username}/backlog${query}`);
  const page = res.statusCode === 200 ? res.json<Page<BacklogItem>>() : null;
  return { status: res.statusCode, page, ids: page?.items.map((item) => item.media.id) ?? [] };
}

/** Everything in a user's backlog, in order, following cursors. */
async function allIds(owner: SignedUpUser, query = '') {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const { page } = await backlogOf(
      owner,
      owner,
      `?limit=100${query}${cursor ? `&cursor=${cursor}` : ''}`,
    );
    ids.push(...page!.items.map((item) => item.media.id));
    cursor = page!.nextCursor;
  } while (cursor);
  return ids;
}

async function add(user: SignedUpUser, mediaId: string, extra: Record<string, unknown> = {}) {
  const res = await as(user).post('/v1/me/backlog', { mediaId, ...extra });
  expect([200, 201], res.body).toContain(res.statusCode);
  return res;
}

const move = (user: SignedUpUser, mediaId: string, body: Record<string, unknown>) =>
  as(user).patch(`/v1/me/backlog/${mediaId}`, body);

type Tuple<T, N extends number, R extends T[] = []> = R['length'] extends N
  ? R
  : Tuple<T, N, [...R, T]>;

/** A backlog of `count` films, in the order made (typed as a tuple, so it destructures). */
async function queue<N extends number>(user: SignedUpUser, count: N): Promise<Tuple<string, N>> {
  const films: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const film = await works.film();
    await add(user, film);
    films.push(film);
  }
  return films as Tuple<string, N>;
}

describe('adding', () => {
  it('queues at the end, idempotently, and shows it on the list', async () => {
    const user = await signup(ctx().app);
    const [a, b] = [await works.film(), await works.film()];
    expect((await as(user).post('/v1/me/backlog', { mediaId: a })).statusCode).toBe(201);
    expect(
      (await as(user).post('/v1/me/backlog', { mediaId: b, note: 'for the weekend' })).statusCode,
    ).toBe(201);
    const again = await as(user).post('/v1/me/backlog', { mediaId: a });
    expect(again.statusCode).toBe(200);
    expect(again.json<BacklogItem>().media.id).toBe(a);

    const { page } = await backlogOf(user);
    expect(page!.items.map((item) => item.media.id)).toEqual([a, b]);
    expect(page!.items[1]).toMatchObject({ note: 'for the weekend' });
    expect(page!.items[0]!.addedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect((await statsOf(a)).backlogCount).toBe(1);
  });

  it('can start the queue, and re-adding with a note only changes the note', async () => {
    const user = await signup(ctx().app);
    const [a, b, c] = await queue(user, 3);
    const d = await works.film();
    await add(user, d, { to: 'first' });
    expect(await allIds(user)).toEqual([d, a, b, c]);
    const res = await as(user).post('/v1/me/backlog', { mediaId: c, note: 'updated', to: 'first' });
    expect(res.statusCode).toBe(200);
    expect(res.json<BacklogItem>().note).toBe('updated');
    expect(await allIds(user)).toEqual([d, a, b, c]);
  });

  it('accepts films, series, albums and tracks, but not seasons or episodes', async () => {
    const user = await signup(ctx().app);
    const s = await works.series([2]);
    const { album, tracks } = await works.album();
    for (const id of [await works.film(), s.series, album, tracks[0]!]) await add(user, id);
    for (const id of [s.seasons[0]!, s.episodes[0]![0]!]) {
      const res = await as(user).post('/v1/me/backlog', { mediaId: id });
      expect(res.statusCode).toBe(400);
      expect(errorCode(res)).toBe('not_backlog_kind');
    }
    expect((await allIds(user)).length).toBe(4);
  });

  it('validates input and access', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    expect((await as(null).post('/v1/me/backlog', { mediaId: film })).statusCode).toBe(401);
    expect((await as(user).post('/v1/me/backlog', { mediaId: MISSING })).statusCode).toBe(404);
    for (const body of [
      {},
      { mediaId: 'nope' },
      { mediaId: film, note: 'x'.repeat(281) },
      { mediaId: film, to: 'middle' },
      { mediaId: film, extra: 1 },
    ]) {
      expect((await as(user).post('/v1/me/backlog', body)).statusCode, JSON.stringify(body)).toBe(
        400,
      );
    }
    const adult = await works.film();
    await sql('UPDATE media SET is_adult = true WHERE id = $1', [adult]);
    expect((await as(user).post('/v1/me/backlog', { mediaId: adult })).statusCode).toBe(404);
    expect((await allIds(user)).length).toBe(0);
  });

  it(`refuses more than ${BACKLOG_MAX_ITEMS} items`, async () => {
    const user = await signup(ctx().app);
    const films = await sql<{ id: string }>(
      `INSERT INTO media (kind, slug, title)
       SELECT 'film', 'bulk-' || $1::text || '-' || g, 'Bulk ' || g FROM generate_series(1, $2::int) g RETURNING id`,
      [process.pid, BACKLOG_MAX_ITEMS],
    );
    const keys = evenKeys(films.length);
    await sql(
      `INSERT INTO backlog_items (user_id, media_id, position)
       SELECT $1, m, k FROM unnest($2::uuid[], $3::text[]) AS t(m, k)`,
      [user.id, films.map((f) => f.id), keys],
    );
    const extra = await works.film();
    const res = await as(user).post('/v1/me/backlog', { mediaId: extra });
    expect(res.statusCode).toBe(409);
    expect(errorCode(res)).toBe('backlog_full');
    // Re-adding something already there is still fine, and room reopens after a removal.
    expect((await as(user).post('/v1/me/backlog', { mediaId: films[0]!.id })).statusCode).toBe(200);
    expect((await as(user).del(`/v1/me/backlog/${films[5]!.id}`)).statusCode).toBe(204);
    expect((await as(user).post('/v1/me/backlog', { mediaId: extra })).statusCode).toBe(201);
    const { page } = await backlogOf(user, user, '?limit=3');
    expect(page!.items).toHaveLength(3);
  });
});

describe('reordering', () => {
  it('moves to the ends, and next to neighbours', async () => {
    const user = await signup(ctx().app);
    const [a, b, c, d] = await queue(user, 4); // a b c d

    expect((await move(user, d, { to: 'first' })).statusCode).toBe(200);
    expect(await allIds(user)).toEqual([d, a, b, c]);
    await move(user, d, { to: 'last' });
    expect(await allIds(user)).toEqual([a, b, c, d]);
    await move(user, a, { after: c }); // only after: right behind c
    expect(await allIds(user)).toEqual([b, c, a, d]);
    await move(user, d, { before: c }); // only before: right ahead of c
    expect(await allIds(user)).toEqual([b, d, c, a]);
    await move(user, a, { after: b, before: d }); // both
    expect(await allIds(user)).toEqual([b, a, d, c]);
    await move(user, b, { after: a }); // already before it: lands right behind a
    expect(await allIds(user)).toEqual([a, b, d, c]);
    await move(user, c, { before: a });
    expect(await allIds(user)).toEqual([c, a, b, d]);
  });

  it('edits the note with or without moving', async () => {
    const user = await signup(ctx().app);
    const [a, b] = await queue(user, 2);
    let res = await move(user, a, { note: 'first thing tonight' });
    expect(res.json<BacklogItem>().note).toBe('first thing tonight');
    expect(await allIds(user)).toEqual([a, b]);
    res = await move(user, a, { to: 'last', note: 'changed my mind' });
    expect(res.json<BacklogItem>().note).toBe('changed my mind');
    expect(await allIds(user)).toEqual([b, a]);
    res = await move(user, a, { note: '' });
    expect(res.json<BacklogItem>().note).toBeNull();
  });

  it('rejects impossible placements and leaves the order alone', async () => {
    const user = await signup(ctx().app);
    const other = await signup(ctx().app);
    const [a, b, c] = await queue(user, 3);
    const stranger = (await queue(other, 1))[0]!;
    const notQueued = await works.film();

    for (const body of [
      { after: b }, // itself
      { before: b }, // itself
      { after: stranger }, // someone else's item
      { before: notQueued },
      { after: MISSING },
      { after: c, before: a }, // out of order
      { after: b, before: b },
    ]) {
      const res = await move(user, b, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(errorCode(await move(user, b, { after: stranger }))).toBe('invalid_placement');
    // Combining "to" with neighbours, and empty or unknown bodies, fail validation.
    for (const body of [
      {},
      { to: 'first', after: a },
      { to: 'middle' },
      { after: 'x' },
      { position: 'a' },
    ]) {
      expect((await move(user, c, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await move(user, notQueued, { to: 'first' })).statusCode).toBe(404);
    expect((await move(user, MISSING, { to: 'first' })).statusCode).toBe(404);
    expect((await as(null).patch(`/v1/me/backlog/${a}`, { to: 'last' })).statusCode).toBe(401);
    expect(await allIds(user)).toEqual([a, b, c]);
    // Moving someone else's item is "not in your backlog".
    expect((await move(user, stranger, { to: 'first' })).statusCode).toBe(404);
    expect(await allIds(other)).toEqual([stranger]);
  });

  it('keeps the model order through a long run of random moves', async () => {
    const user = await signup(ctx().app);
    const model = await queue(user, 12);
    let seed = 11;
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let step = 0; step < 80; step += 1) {
      const item = model[next(model.length)]!;
      const others = model.filter((id) => id !== item);
      const kind = next(4);
      let body: Record<string, unknown>;
      let index: number;
      if (kind === 0) {
        body = { to: 'first' };
        index = 0;
      } else if (kind === 1) {
        body = { to: 'last' };
        index = others.length;
      } else if (kind === 2) {
        const anchor = others[next(others.length)]!;
        body = { after: anchor };
        index = others.indexOf(anchor) + 1;
      } else {
        const anchor = others[next(others.length)]!;
        body = { before: anchor };
        index = others.indexOf(anchor);
      }
      const res = await move(user, item, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(200);
      others.splice(index, 0, item);
      model.splice(0, model.length, ...others);
      if (step % 10 === 9) expect(await allIds(user)).toEqual(model);
    }
    expect(await allIds(user)).toEqual(model);
  });

  it('renumbers when keys grow long, without disturbing the order', async () => {
    const user = await signup(ctx().app);
    const [first, second] = await queue(user, 2);
    // A long tail, inserted directly (rate limits make 300+ API adds a poor test).
    const tail = await sql<{ id: string }>(
      `INSERT INTO media (kind, slug, title)
       SELECT 'film', 'tail-' || $1::text || '-' || g, 'Tail ' || g FROM generate_series(1, 260) g RETURNING id`,
      [process.pid],
    );
    const ids = tail.map((row) => row.id);
    await sql(
      `INSERT INTO backlog_items (user_id, media_id, position)
       SELECT $1, m, k FROM unnest($2::uuid[], $3::text[]) AS t(m, k)`,
      [user.id, ids, evenKeys(ids.length).map((key) => `z${key}`)],
    );
    // Wedge each tail item between `first` and the previously wedged one: the worst case for key length.
    let previous = second;
    const wedged: string[] = [];
    for (const id of ids.slice(0, 240)) {
      const res = await move(user, id, { after: first, before: previous });
      expect(res.statusCode, res.body).toBe(200);
      previous = id;
      wedged.push(id);
    }
    const expected = [first, ...wedged.reverse(), second, ...ids.slice(240)];
    expect(await allIds(user)).toEqual(expected);
    const [sizes] = await sql<{ longest: number; total: number }>(
      `SELECT max(length(position))::int AS longest, count(*)::int AS total FROM backlog_items WHERE user_id = $1`,
      [user.id],
    );
    expect(sizes!.total).toBe(262);
    expect(sizes!.longest).toBeLessThanOrEqual(41); // renumbered along the way
    const positions = await sql<{ position: string }>(
      `SELECT position FROM backlog_items WHERE user_id = $1 ORDER BY position`,
      [user.id],
    );
    expect(new Set(positions.map((p) => p.position)).size).toBe(262);
  });

  it('survives parallel adds and moves from one user', async () => {
    const user = await signup(ctx().app);
    const films = await Promise.all(Array.from({ length: 12 }, () => works.film()));
    const adds = await Promise.all(
      films.map((film) => as(user).post('/v1/me/backlog', { mediaId: film })),
    );
    expect(adds.map((r) => r.statusCode)).toEqual(films.map(() => 201));
    const moves = await Promise.all(
      films
        .slice(0, 6)
        .map((film, i) => move(user, film, i % 2 ? { to: 'first' } : { to: 'last' })),
    );
    expect(moves.map((r) => r.statusCode)).toEqual(moves.map(() => 200));
    const ids = await allIds(user);
    expect(new Set(ids)).toEqual(new Set(films));
    expect(ids).toHaveLength(12);
    const positions = await sql<{ position: string }>(
      `SELECT position FROM backlog_items WHERE user_id = $1`,
      [user.id],
    );
    expect(new Set(positions.map((p) => p.position)).size).toBe(12);
  });

  it('adds the same work once when asked in parallel', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => as(user).post('/v1/me/backlog', { mediaId: film })),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(7);
    expect((await statsOf(film)).backlogCount).toBe(1);
  });
});

describe('removing', () => {
  it('is idempotent and keeps the count right', async () => {
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    await add(a, film);
    await add(b, film);
    expect((await statsOf(film)).backlogCount).toBe(2);
    for (let i = 0; i < 2; i += 1) {
      expect((await as(a).del(`/v1/me/backlog/${film}`)).statusCode).toBe(204);
    }
    expect((await statsOf(film)).backlogCount).toBe(1);
    expect(await allIds(a)).toEqual([]);
    expect(await allIds(b)).toEqual([film]);
    expect((await as(null).del(`/v1/me/backlog/${film}`)).statusCode).toBe(401);
    // The aggregate for this work agrees with its rows (other tests here insert rows
    // by raw SQL, so the whole-database reconcile would rightly report those).
    expect(await trackingRepository.recomputeStats(ctx().database.db, { mediaIds: [film] })).toBe(
      0,
    );
  });
});

describe('sorting, filtering and paging', () => {
  async function mixed() {
    const user = await signup(ctx().app);
    const [old, newer, middle] = [
      await works.film({ releaseYear: 1999 }),
      await works.film({ releaseYear: 2020 }),
      await works.film({ releaseYear: 2008 }),
    ];
    const { album } = await works.album();
    const s = await works.series([1]);
    for (const id of [old, newer, middle, album, s.series]) await add(user, id);
    // Popularity = people who completed it: middle 3, old 2, album 1, the rest 0.
    const fans = await Promise.all(Array.from({ length: 3 }, () => signup(ctx().app)));
    for (const [index, work] of [
      [3, middle],
      [2, old],
      [1, album],
    ] as const) {
      for (const fan of fans.slice(0, index))
        await as(fan).put(`/v1/me/media/${work}`, { status: 'completed' });
    }
    return { user, old, newer, middle, album, series: s.series };
  }

  it('orders by position, date added, release date and popularity', async () => {
    const { user, old, newer, middle, album, series } = await mixed();
    expect(await allIds(user)).toEqual([old, newer, middle, album, series]);
    expect(await allIds(user, '&sort=added')).toEqual([series, album, middle, newer, old]);
    // Release: films by year, newest first; the album (2001) and series (2010) fit between them.
    expect(await allIds(user, '&sort=release')).toEqual([newer, series, middle, album, old]);
    const popular = await allIds(user, '&sort=popularity');
    expect(popular.slice(0, 3)).toEqual([middle, old, album]);
    expect(new Set(popular.slice(3))).toEqual(new Set([newer, series]));
  });

  it('filters by kind', async () => {
    const { user, old, newer, middle, album, series } = await mixed();
    expect(new Set(await allIds(user, '&kind=film'))).toEqual(new Set([old, newer, middle]));
    expect(await allIds(user, '&kind=album')).toEqual([album]);
    expect(await allIds(user, '&kind=series')).toEqual([series]);
    expect(await allIds(user, '&kind=track')).toEqual([]);
    expect((await backlogOf(user, user, '?kind=episode')).status).toBe(400);
    expect((await backlogOf(user, user, '?sort=random')).status).toBe(400);
  });

  it('pages every sort without repeating or skipping', async () => {
    const { user } = await mixed();
    for (const sort of ['position', 'added', 'release', 'popularity']) {
      const whole = await allIds(user, `&sort=${sort}`);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const { page } = await backlogOf(
          user,
          user,
          `?sort=${sort}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        );
        seen.push(...page!.items.map((item) => item.media.id));
        cursor = page!.nextCursor;
      } while (cursor);
      expect(seen, sort).toEqual(whole);
      expect(new Set(seen).size).toBe(5);
    }
  });

  it('rejects tampered cursors', async () => {
    const { user } = await mixed();
    const forge = (k: string) =>
      Buffer.from(JSON.stringify({ k, id: MISSING })).toString('base64url');
    const cases: Array<[string, string]> = [
      ['position', "a'; DROP TABLE backlog_items; --"],
      ['popularity', 'many'],
      ['release', 'tomorrow'],
      ['added', 'sometime'],
    ];
    for (const [sort, k] of cases) {
      const res = await backlogOf(user, user, `?sort=${sort}&cursor=${forge(k)}`);
      expect(res.status, sort).toBe(400);
    }
    expect((await backlogOf(user, user, '?cursor=!!!')).status).toBe(400);
    expect(await sql('SELECT 1 FROM backlog_items WHERE user_id = $1', [user.id])).toHaveLength(5);
  });

  it('leaves out works that have become hidden', async () => {
    const user = await signup(ctx().app);
    const [a, b] = await queue(user, 2);
    await sql('UPDATE media SET is_adult = true WHERE id = $1', [a]);
    expect(await allIds(user)).toEqual([b]);
  });
});

describe('privacy', () => {
  it('is public by default, then follows the backlog setting', async () => {
    const [owner, stranger, follower] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await queue(owner, 2);
    await as(follower).post(`/v1/users/${owner.username}/follow`);

    expect((await backlogOf(owner, null)).status).toBe(200);
    expect((await backlogOf(owner, stranger)).status).toBe(200);

    await as(owner).patch('/v1/me/settings', { backlogVisibility: 'followers' });
    expect((await backlogOf(owner, null)).status).toBe(404);
    expect((await backlogOf(owner, stranger)).status).toBe(404);
    expect((await backlogOf(owner, follower)).status).toBe(200);

    await as(owner).patch('/v1/me/settings', { backlogVisibility: 'private' });
    expect((await backlogOf(owner, follower)).status).toBe(404);
    expect((await backlogOf(owner, owner)).status).toBe(200);
  });

  it('is hidden by blocks, private accounts and hidden profiles', async () => {
    const [owner, stranger, follower, blocked] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    await queue(owner, 1);
    await as(follower).post(`/v1/users/${owner.username}/follow`);

    await as(owner).patch('/v1/me/settings', { requireFollowApproval: true });
    expect((await backlogOf(owner, stranger)).status).toBe(404);
    expect((await backlogOf(owner, follower)).status).toBe(200);
    await as(owner).patch('/v1/me/settings', { requireFollowApproval: false });

    await as(owner).post(`/v1/users/${blocked.username}/block`);
    expect((await backlogOf(owner, blocked)).status).toBe(404);

    await as(owner).patch('/v1/me/settings', {
      profileVisibility: 'private',
      backlogVisibility: 'public',
    });
    expect((await backlogOf(owner, stranger)).status).toBe(404);
    expect((await backlogOf(owner, owner)).status).toBe(200);
    expect((await backlogOf({ ...owner, username: 'nobody_here' }, null)).status).toBe(404);
  });
});

describe('storage', () => {
  it('orders positions bytewise (collation C), not by locale', async () => {
    const [column] = await sql<{ collation: string }>(
      `SELECT collation_name AS collation FROM information_schema.columns
       WHERE table_name = 'backlog_items' AND column_name = 'position'`,
    );
    expect(column!.collation).toBe('C');
    const user = await signup(ctx().app);
    const films = await Promise.all([works.film(), works.film(), works.film()]);
    await sql(
      `INSERT INTO backlog_items (user_id, media_id, position)
       SELECT $1, m, k FROM unnest($2::uuid[], $3::text[]) AS t(m, k)`,
      [user.id, films, ['a', 'B', '1']],
    );
    const rows = await sql<{ position: string }>(
      'SELECT position FROM backlog_items WHERE user_id = $1 ORDER BY position',
      [user.id],
    );
    expect(rows.map((r) => r.position)).toEqual(['1', 'B', 'a']);
    expect(await allIds(user)).toEqual([films[2], films[1], films[0]]);
  });

  it('refuses malformed positions and notes at the database', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    for (const position of ['', 'has space', 'x'.repeat(65), 'ünï']) {
      await expect(
        sql('INSERT INTO backlog_items (user_id, media_id, position) VALUES ($1, $2, $3)', [
          user.id,
          film,
          position,
        ]),
        position,
      ).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('removes a purged account’s backlog and fixes the counts', async () => {
    const user = await signup(ctx().app);
    const film = await works.film();
    await add(user, film);
    await as(user).post('/v1/me/delete', { password: user.password });
    await sql(`UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`, [
      user.id,
    ]);
    await ctx().app.services.users.purgeDueAccounts();
    expect(await sql('SELECT 1 FROM backlog_items WHERE user_id = $1', [user.id])).toHaveLength(0);
    expect((await statsOf(film)).backlogCount).toBe(0);
  });
});
