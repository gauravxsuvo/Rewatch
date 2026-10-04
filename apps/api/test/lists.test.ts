import {
  LIST_MAX_ITEMS,
  LISTS_PER_USER_MAX,
  type List,
  type ListItem,
  type ListItemResult,
  type MyListEntry,
  type Page,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { MAX_KEY_LENGTH } from '../src/lib/fractional-index';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

const MISSING = '00000000-0000-7000-8000-000000000000';
const errorOf = (res: { json: () => unknown }) =>
  (res.json() as { error: { code: string; details?: Record<string, unknown> } }).error;

async function makeList(user: SignedUpUser, body: Record<string, unknown> = {}): Promise<List> {
  const res = await as(user).post('/v1/lists', { title: 'A list', visibility: 'public', ...body });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<List>();
}

async function addItem(
  user: SignedUpUser,
  list: string,
  body: Record<string, unknown>,
): Promise<ListItemResult> {
  const res = await as(user).post(`/v1/lists/${list}/items`, body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<ListItemResult>();
}

const getList = async (viewer: SignedUpUser | null, id: string) =>
  (await as(viewer).get(`/v1/lists/${id}`)).json<List>();

/** The list's items in order, following cursors. */
async function itemsOf(
  viewer: SignedUpUser | null,
  list: string,
  limit = 100,
): Promise<ListItem[]> {
  const items: ListItem[] = [];
  let cursor: string | null = null;
  do {
    const res = await as(viewer).get(
      `/v1/lists/${list}/items?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`,
    );
    expect(res.statusCode, res.body).toBe(200);
    const page: Page<ListItem> = res.json<Page<ListItem>>();
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

const workIds = async (viewer: SignedUpUser | null, list: string, pageSize = 100) =>
  (await itemsOf(viewer, list, pageSize)).map((item) => item.media?.id ?? item.person?.id);

type Tuple<T, N extends number, R extends T[] = []> = R['length'] extends N
  ? R
  : Tuple<T, N, [...R, T]>;

/** A list holding `count` new films, in the order made. */
async function listOfFilms<N extends number>(owner: SignedUpUser, count: N) {
  const list = await makeList(owner);
  const films: string[] = [];
  const items: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const film = await works.film();
    films.push(film);
    items.push((await addItem(owner, list.id, { mediaId: film })).item.id);
  }
  return { list, films: films as Tuple<string, N>, items: items as Tuple<string, N> };
}

describe('creating a list', () => {
  it('starts empty with the owner’s default visibility and a slug made from the title', async () => {
    const user = await signup(ctx().app);
    await as(user).patch('/v1/me/settings', { defaultListVisibility: 'unlisted' });
    const res = await as(user).post('/v1/lists', { title: '  Films about time  ' });
    expect(res.statusCode).toBe(201);
    expect(res.json<List>()).toMatchObject({
      slug: 'films-about-time',
      title: 'Films about time',
      description: null,
      visibility: 'unlisted',
      isRanked: false,
      coverMediaId: null,
      itemCount: 0,
      likeCount: 0,
      saveCount: 0,
      commentCount: 0,
      likedByMe: false,
      savedByMe: false,
      version: 1,
      preview: [],
      owner: { id: user.id, username: user.username },
    });
    const explicit = await makeList(user, {
      title: 'Ranked',
      visibility: 'private',
      isRanked: true,
      description: 'Line one\r\n\r\n\r\n\r\nLine two',
    });
    expect(explicit).toMatchObject({
      visibility: 'private',
      isRanked: true,
      description: 'Line one\n\nLine two',
    });
  });

  it('picks the next free slug when titles repeat or leave nothing to slug', async () => {
    const user = await signup(ctx().app);
    const slugs = [];
    for (const title of [
      'Best of 2024!',
      'Best of 2024',
      'best of 2024',
      '★★★',
      '★★',
      'A',
      'A 2',
      'a',
    ]) {
      slugs.push((await makeList(user, { title })).slug);
    }
    expect(slugs).toEqual([
      'best-of-2024',
      'best-of-2024-2',
      'best-of-2024-3',
      'list',
      'list-2',
      'a',
      'a-2',
      'a-3',
    ]);
  });

  it('gives lists created at the same moment different slugs', async () => {
    const user = await signup(ctx().app);
    const created = await Promise.all(
      Array.from({ length: 6 }, () => as(user).post('/v1/lists', { title: 'Twins' })),
    );
    expect(created.map((res) => res.statusCode)).toEqual(Array(6).fill(201));
    expect(new Set(created.map((res) => res.json<List>().slug)).size).toBe(6);
  });

  it('rejects bad input', async () => {
    const user = await signup(ctx().app);
    const bad = [
      {},
      { title: '' },
      { title: '   ' },
      { title: 'x'.repeat(121) },
      { title: 'two\nlines' },
      { title: 'bell\u0007' },
      { title: 'ok', description: 'y'.repeat(5001) },
      { title: 'ok', visibility: 'friends' },
      { title: 'ok', extra: true },
    ];
    for (const body of bad) {
      expect((await as(user).post('/v1/lists', body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await as(null).post('/v1/lists', { title: 'Hi' })).statusCode).toBe(401);
  });

  it('caps how many lists one person has', async () => {
    const user = await signup(ctx().app);
    await sql(
      `INSERT INTO lists (owner_id, slug, title)
       SELECT $1, 'bulk-' || g, 'Bulk ' || g FROM generate_series(1, $2::int) g`,
      [user.id, LISTS_PER_USER_MAX],
    );
    const res = await as(user).post('/v1/lists', { title: 'One too many' });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('too_many_lists');
  });

  it('keeps to the cap even when lists are created at the same moment', async () => {
    const user = await signup(ctx().app);
    await sql(
      `INSERT INTO lists (owner_id, slug, title)
       SELECT $1, 'bulk-' || g, 'Bulk ' || g FROM generate_series(1, $2::int) g`,
      [user.id, LISTS_PER_USER_MAX - 2],
    );
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, n) => as(user).post('/v1/lists', { title: `Racer ${n}` })),
    );
    expect(results.map((res) => res.statusCode).sort()).toEqual([201, 201, 409, 409, 409, 409]);
    const [row] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM lists WHERE owner_id = $1`,
      [user.id],
    );
    expect(row!.n).toBe(LISTS_PER_USER_MAX);
  });
});

describe('reading a list', () => {
  it('opens by id and by owner and slug, for anyone when it is public', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner, { title: 'Open to all' });
    expect(await getList(null, list.id)).toMatchObject({ id: list.id, slug: 'open-to-all' });
    const bySlug = await as(null).get(`/v1/users/${owner.username}/lists/open-to-all`);
    expect(bySlug.json<List>().id).toBe(list.id);
    expect((await as(null).get(`/v1/users/${owner.username}/lists/nothing-here`)).statusCode).toBe(
      404,
    );
    expect((await as(null).get(`/v1/lists/${MISSING}`)).statusCode).toBe(404);
    expect((await as(null).get('/v1/lists/not-a-uuid')).statusCode).toBe(400);
  });

  it('shows up to four works as a preview, the cover first, and skips people', async () => {
    const owner = await signup(ctx().app);
    const { list, films } = await listOfFilms(owner, 5);
    await addItem(owner, list.id, { personId: await works.person(), to: 'first' });
    expect((await getList(null, list.id)).preview.map((work) => work.id)).toEqual(
      films.slice(0, 4),
    );
    const res = await as(owner).patch(`/v1/lists/${list.id}`, { coverMediaId: films[4] });
    expect(res.json<List>().preview.map((work) => work.id)).toEqual([
      films[4],
      films[0],
      films[1],
      films[2],
    ]);
  });
});

describe('editing a list', () => {
  it('changes the details, keeps the slug, and counts each change as a new version', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner, { title: 'First name', description: 'Words' });
    const res = await as(owner).patch(`/v1/lists/${list.id}`, {
      title: 'Second name',
      description: '',
      visibility: 'unlisted',
      isRanked: true,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<List>()).toMatchObject({
      slug: list.slug,
      title: 'Second name',
      description: null,
      visibility: 'unlisted',
      isRanked: true,
      version: 2,
    });
    expect(new Date(res.json<List>().updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(list.updatedAt).getTime(),
    );
    // The old title's slug still opens it.
    expect((await as(null).get(`/v1/users/${owner.username}/lists/first-name`)).statusCode).toBe(
      200,
    );
  });

  it('refuses an edit made on an out-of-date version, and says what the version is now', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    expect(
      (await as(owner).patch(`/v1/lists/${list.id}`, { title: 'Tab one', version: 1 })).statusCode,
    ).toBe(200);
    const stale = await as(owner).patch(`/v1/lists/${list.id}`, { title: 'Tab two', version: 1 });
    expect(stale.statusCode).toBe(409);
    expect(errorOf(stale)).toMatchObject({
      code: 'version_conflict',
      details: { currentVersion: 2 },
    });
    expect((await getList(owner, list.id)).title).toBe('Tab one');
    // Items count too: adding one makes version 2 stale for an item change as well.
    await addItem(owner, list.id, { mediaId: await works.film() });
    const late = await as(owner).post(`/v1/lists/${list.id}/items`, {
      mediaId: await works.film(),
      version: 2,
    });
    expect(late.statusCode).toBe(409);
    expect(errorOf(late).details).toEqual({ currentVersion: 3 });
  });

  it('only the owner can edit or delete, and a change needs something to change', async () => {
    const [owner, other] = [await signup(ctx().app), await signup(ctx().app)];
    const list = await makeList(owner);
    expect((await as(other).patch(`/v1/lists/${list.id}`, { title: 'Mine now' })).statusCode).toBe(
      404,
    );
    expect((await as(other).del(`/v1/lists/${list.id}`)).statusCode).toBe(404);
    expect((await as(null).patch(`/v1/lists/${list.id}`, { title: 'x' })).statusCode).toBe(401);
    for (const body of [
      {},
      { version: 1 },
      { title: '' },
      { visibility: 'everyone' },
      { slug: 'x' },
    ]) {
      expect(
        (await as(owner).patch(`/v1/lists/${list.id}`, body)).statusCode,
        JSON.stringify(body),
      ).toBe(400);
    }
    expect((await getList(owner, list.id)).title).toBe('A list');
  });

  it('takes a work of the list as its cover, and goes back to "the first one"', async () => {
    const owner = await signup(ctx().app);
    const { list, films, items } = await listOfFilms(owner, 3);
    const outsider = await works.film();
    const bad = await as(owner).patch(`/v1/lists/${list.id}`, { coverMediaId: outsider });
    expect(bad.statusCode).toBe(400);
    expect(errorOf(bad).code).toBe('invalid_cover');
    const set = await as(owner).patch(`/v1/lists/${list.id}`, { coverMediaId: films[2] });
    expect(set.json<List>().coverMediaId).toBe(films[2]);
    // Removing the cover's item clears it.
    await as(owner).del(`/v1/lists/${list.id}/items/${items[2]}`);
    expect((await getList(owner, list.id)).coverMediaId).toBeNull();
    await as(owner).patch(`/v1/lists/${list.id}`, { coverMediaId: films[1] });
    const reset = await as(owner).patch(`/v1/lists/${list.id}`, { coverMediaId: null });
    expect(reset.json<List>().coverMediaId).toBeNull();
  });

  it('deletes for good, taking items, likes, saves and comments with it', async () => {
    const [owner, fan] = [await signup(ctx().app), await signup(ctx().app)];
    const { list } = await listOfFilms(owner, 2);
    await as(fan).post(`/v1/lists/${list.id}/like`);
    await as(fan).post(`/v1/lists/${list.id}/save`);
    await as(fan).post(`/v1/lists/${list.id}/comments`, { body: 'Nice' });
    expect((await as(owner).del(`/v1/lists/${list.id}`)).statusCode).toBe(204);
    for (const table of ['list_items', 'list_likes', 'list_saves']) {
      const [row] = await sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} WHERE list_id = $1`,
        [list.id],
      );
      expect(row!.n, table).toBe(0);
    }
    const [comments] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM comments WHERE list_id = $1`,
      [list.id],
    );
    expect(comments!.n).toBe(0);
    expect((await as(null).get(`/v1/lists/${list.id}`)).statusCode).toBe(404);
    expect((await as(owner).del(`/v1/lists/${list.id}`)).statusCode).toBe(404);
    // The slug is free again.
    expect((await makeList(owner, { title: 'A list' })).slug).toBe('a-list');
  });
});

describe('items', () => {
  it('adds works and people at the end, once each, with a note', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    const [film, person] = [await works.film(), await works.person('Ada Lovelace')];
    const first = await addItem(owner, list.id, { mediaId: film, note: '  Watch with sound  ' });
    expect(first).toMatchObject({
      version: 2,
      itemCount: 1,
      item: { rank: 1, note: 'Watch with sound', person: null, media: { id: film } },
    });
    const second = await addItem(owner, list.id, { personId: person });
    expect(second).toMatchObject({
      version: 3,
      itemCount: 2,
      item: { rank: 2, media: null, note: null, person: { id: person, name: 'Ada Lovelace' } },
    });
    expect(await workIds(null, list.id)).toEqual([film, person]);
    expect(await getList(null, list.id)).toMatchObject({ itemCount: 2, version: 3 });
  });

  it('rejects a repeat, naming the item already there', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    const [film, person] = [await works.film(), await works.person()];
    const filmItem = await addItem(owner, list.id, { mediaId: film });
    const personItem = await addItem(owner, list.id, { personId: person });
    const again = await as(owner).post(`/v1/lists/${list.id}/items`, { mediaId: film });
    expect(again.statusCode).toBe(409);
    expect(errorOf(again)).toMatchObject({
      code: 'already_in_list',
      details: { itemId: filmItem.item.id },
    });
    const personAgain = await as(owner).post(`/v1/lists/${list.id}/items`, { personId: person });
    expect(errorOf(personAgain).details).toEqual({ itemId: personItem.item.id });
    // The same work can be in other lists.
    const other = await makeList(owner, { title: 'Another' });
    await addItem(owner, other.id, { mediaId: film });
    expect((await getList(owner, list.id)).itemCount).toBe(2);
  });

  it('asks for exactly one subject and refuses unknown, hidden and merged ones', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    const [film, person] = [await works.film(), await works.person()];
    const post = (body: Record<string, unknown>) =>
      as(owner).post(`/v1/lists/${list.id}/items`, body);
    expect((await post({})).statusCode).toBe(400);
    expect((await post({ mediaId: film, personId: person })).statusCode).toBe(400);
    expect((await post({ mediaId: film, to: 'first', after: MISSING })).statusCode).toBe(400);
    expect((await post({ mediaId: film, note: 'n'.repeat(1001) })).statusCode).toBe(400);
    expect((await post({ mediaId: MISSING })).statusCode).toBe(404);
    expect((await post({ personId: MISSING })).statusCode).toBe(404);
    const adult = await works.film();
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    expect((await post({ mediaId: adult })).statusCode).toBe(404);
    const merged = await works.film();
    await sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [merged, film]);
    expect((await post({ mediaId: merged })).statusCode).toBe(404);
    const mergedPerson = await works.person();
    await sql(`UPDATE people SET merged_into_id = $2 WHERE id = $1`, [mergedPerson, person]);
    expect((await post({ personId: mergedPerson })).statusCode).toBe(404);
    expect((await getList(owner, list.id)).itemCount).toBe(0);
    // Not for other people's lists, and not signed out.
    const stranger = await signup(ctx().app);
    expect(
      (await as(stranger).post(`/v1/lists/${list.id}/items`, { mediaId: film })).statusCode,
    ).toBe(404);
    expect((await as(null).post(`/v1/lists/${list.id}/items`, { mediaId: film })).statusCode).toBe(
      401,
    );
  });

  it('works for every kind of work: films, series, seasons, episodes, albums, tracks', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    const series = await works.series([2]);
    const album = await works.album(2);
    const ids = [
      await works.film(),
      series.series,
      series.seasons[0]!,
      series.episodes[0]![0]!,
      album.album,
      album.tracks[0]!,
    ];
    for (const mediaId of ids) await addItem(owner, list.id, { mediaId });
    expect(await workIds(owner, list.id)).toEqual(ids);
  });

  it('places items first, last, after or before a neighbour', async () => {
    const owner = await signup(ctx().app);
    const { list, films, items } = await listOfFilms(owner, 3);
    const [a, b, c] = films;
    const [ia, ib] = items;
    const [d, e, f, g] = [
      await works.film(),
      await works.film(),
      await works.film(),
      await works.film(),
    ];
    await addItem(owner, list.id, { mediaId: d, to: 'first' });
    await addItem(owner, list.id, { mediaId: e, after: ia });
    await addItem(owner, list.id, { mediaId: f, before: ib });
    await addItem(owner, list.id, { mediaId: g, after: ia, before: ib });
    expect(await workIds(owner, list.id)).toEqual([d, a, e, g, f, b, c]);
    const ranks = (await itemsOf(owner, list.id)).map((item) => item.rank);
    expect(ranks).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('rejects placements that make no sense', async () => {
    const owner = await signup(ctx().app);
    const { list, items } = await listOfFilms(owner, 3);
    const other = await listOfFilms(owner, 1);
    const post = (body: Record<string, unknown>) =>
      as(owner).post(`/v1/lists/${list.id}/items`, { mediaId: undefined, ...body });
    for (const placement of [
      { after: MISSING },
      { before: MISSING },
      { after: other.items[0] }, // an item of a different list
      { after: items[2], before: items[0] }, // the wrong way round
    ]) {
      const res = await post({ mediaId: await works.film(), ...placement });
      expect(res.statusCode, JSON.stringify(placement)).toBe(400);
      expect(errorOf(res).code).toBe('invalid_placement');
    }
    expect((await getList(owner, list.id)).itemCount).toBe(3);
  });

  it('moves items and edits notes', async () => {
    const owner = await signup(ctx().app);
    const { list, films, items } = await listOfFilms(owner, 4);
    const [a, b, c, d] = films;
    const [ia, ib, ic, id] = items;
    const move = (item: string, body: Record<string, unknown>) =>
      as(owner).patch(`/v1/lists/${list.id}/items/${item}`, body);
    expect((await move(id, { to: 'first' })).statusCode).toBe(200);
    expect(await workIds(owner, list.id)).toEqual([d, a, b, c]);
    expect((await move(ia, { after: ic })).statusCode).toBe(200);
    expect(await workIds(owner, list.id)).toEqual([d, b, c, a]);
    expect((await move(ic, { before: id })).statusCode).toBe(200);
    expect(await workIds(owner, list.id)).toEqual([c, d, b, a]);
    expect((await move(ic, { to: 'last' })).statusCode).toBe(200);
    expect(await workIds(owner, list.id)).toEqual([d, b, a, c]);
    // Beside itself is not a place.
    expect((await move(ia, { after: ia })).statusCode).toBe(400);
    expect((await move(ia, { after: MISSING })).statusCode).toBe(400);

    const noted = await move(ib, { note: 'Rewatch first' });
    expect(noted.json<ListItemResult>().item).toMatchObject({ note: 'Rewatch first', rank: 2 });
    const cleared = await move(ib, { note: '' });
    expect(cleared.json<ListItemResult>().item.note).toBeNull();
    expect((await move(ib, {})).statusCode).toBe(400);
    expect((await move(ib, { to: 'first', after: ia })).statusCode).toBe(400);
    expect((await move(MISSING, { to: 'first' })).statusCode).toBe(404);
    const stranger = await signup(ctx().app);
    expect(
      (await as(stranger).patch(`/v1/lists/${list.id}/items/${ib}`, { to: 'first' })).statusCode,
    ).toBe(404);
  });

  it('keeps counting and ordering when keys have grown too long', async () => {
    const owner = await signup(ctx().app);
    const { list, items } = await listOfFilms(owner, 2);
    // Two neighbours whose keys leave no short key between them.
    await sql(`UPDATE list_items SET position = 'V' WHERE id = $1`, [items[0]]);
    await sql(`UPDATE list_items SET position = $2 WHERE id = $1`, [
      items[1],
      `V${'0'.repeat(MAX_KEY_LENGTH)}1`,
    ]);
    const film = await works.film();
    await addItem(owner, list.id, { mediaId: film, after: items[0], before: items[1] });
    const rows = await sql<{ position: string }>(
      `SELECT position FROM list_items WHERE list_id = $1 ORDER BY position`,
      [list.id],
    );
    expect(rows.every((row) => row.position.length <= MAX_KEY_LENGTH)).toBe(true);
    const order = await itemsOf(owner, list.id);
    expect([order[0]!.id, order[2]!.id]).toEqual([items[0], items[1]]);
    expect(order[1]!.media!.id).toBe(film);
  });

  it('removes an item, idempotently, closing the gap', async () => {
    const owner = await signup(ctx().app);
    const { list, films, items } = await listOfFilms(owner, 3);
    expect((await as(owner).del(`/v1/lists/${list.id}/items/${items[1]}`)).statusCode).toBe(204);
    expect(await workIds(owner, list.id)).toEqual([films[0], films[2]]);
    expect((await itemsOf(owner, list.id)).map((item) => item.rank)).toEqual([1, 2]);
    const before = await getList(owner, list.id);
    expect(before).toMatchObject({ itemCount: 2, version: 5 });
    expect((await as(owner).del(`/v1/lists/${list.id}/items/${items[1]}`)).statusCode).toBe(204);
    expect(await getList(owner, list.id)).toMatchObject({ itemCount: 2, version: 5 });
    const stranger = await signup(ctx().app);
    expect((await as(stranger).del(`/v1/lists/${list.id}/items/${items[0]}`)).statusCode).toBe(404);
    expect((await as(owner).del(`/v1/lists/${MISSING}/items/${items[0]}`)).statusCode).toBe(404);
  });

  it('pages through items with a cursor and rejects a tampered one', async () => {
    const owner = await signup(ctx().app);
    const { list, films } = await listOfFilms(owner, 5);
    const first = (await as(owner).get(`/v1/lists/${list.id}/items?limit=2`)).json<
      Page<ListItem>
    >();
    expect(first.items.map((item) => item.media!.id)).toEqual([films[0], films[1]]);
    expect(first.nextCursor).not.toBeNull();
    expect(await workIds(owner, list.id, 2)).toEqual([...films]);
    for (const cursor of ['nonsense', Buffer.from('{"p":"!","id":"x"}').toString('base64url')]) {
      expect((await as(owner).get(`/v1/lists/${list.id}/items?cursor=${cursor}`)).statusCode).toBe(
        400,
      );
    }
  });

  it('holds only so many items', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    await sql(
      `WITH made AS (
         INSERT INTO media (kind, slug, title)
         SELECT 'film', 'bulk-' || $1::text || '-' || g, 'Bulk ' || g FROM generate_series(1, $2::int) g
         RETURNING id)
       INSERT INTO list_items (list_id, media_id, position)
       SELECT $3::uuid, id, 'V' || (row_number() OVER ())::text FROM made`,
      [list.id.slice(0, 8), LIST_MAX_ITEMS, list.id],
    );
    await sql(`UPDATE lists SET item_count = $2 WHERE id = $1`, [list.id, LIST_MAX_ITEMS]);
    const res = await as(owner).post(`/v1/lists/${list.id}/items`, { mediaId: await works.film() });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('list_full');
  });

  it('leaves out works that have since been merged away or hidden, without breaking the pages', async () => {
    const owner = await signup(ctx().app);
    const { list, films } = await listOfFilms(owner, 4);
    const person = await works.person();
    const dropped = await addItem(owner, list.id, { personId: person });
    await sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [films[1], films[0]]);
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [films[2]]);
    await sql(`UPDATE people SET merged_into_id = $2 WHERE id = $1`, [
      person,
      await works.person(),
    ]);
    expect(dropped.item.id).toBeTruthy();
    const items = await itemsOf(owner, list.id, 1);
    expect(items.map((item) => item.media?.id)).toEqual([films[0], films[3]]);
    expect(items.map((item) => item.rank)).toEqual([1, 2]);
    expect((await getList(owner, list.id)).preview.map((work) => work.id)).toEqual([
      films[0],
      films[3],
    ]);
    // The stored count is what the owner added; the nightly repair counts rows, not what is shown.
    expect((await getList(owner, list.id)).itemCount).toBe(5);
  });
});

describe('two things happening at once', () => {
  it('adds many works in parallel without losing any or sharing a place', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    const films = await Promise.all(Array.from({ length: 12 }, () => works.film()));
    const results = await Promise.all(
      films.map((mediaId) => as(owner).post(`/v1/lists/${list.id}/items`, { mediaId })),
    );
    expect(results.map((res) => res.statusCode)).toEqual(Array(12).fill(201));
    const [row] = await sql<{ n: number; d: number }>(
      `SELECT count(*)::int AS n, count(DISTINCT position)::int AS d FROM list_items WHERE list_id = $1`,
      [list.id],
    );
    expect(row).toEqual({ n: 12, d: 12 });
    expect(await getList(owner, list.id)).toMatchObject({ itemCount: 12, version: 13 });
    expect(new Set(await workIds(owner, list.id))).toEqual(new Set(films));
  });

  it('adds the same work twice at once: one wins, the other is told it is there', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    const film = await works.film();
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        as(owner).post(`/v1/lists/${list.id}/items`, { mediaId: film }),
      ),
    );
    expect(results.map((res) => res.statusCode).sort()).toEqual([201, 409, 409, 409]);
    expect((await getList(owner, list.id)).itemCount).toBe(1);
  });

  it('reorders in parallel without losing, duplicating or sharing places', async () => {
    const owner = await signup(ctx().app);
    const { list, items } = await listOfFilms(owner, 10);
    const results = await Promise.all(
      items.map((item, index) =>
        as(owner).patch(`/v1/lists/${list.id}/items/${item}`, {
          to: index % 2 === 0 ? 'first' : 'last',
        }),
      ),
    );
    expect(results.map((res) => res.statusCode)).toEqual(Array(10).fill(200));
    const order = await itemsOf(owner, list.id);
    expect(order).toHaveLength(10);
    expect(new Set(order.map((item) => item.id))).toEqual(new Set(items));
    const [row] = await sql<{ d: number }>(
      `SELECT count(DISTINCT position)::int AS d FROM list_items WHERE list_id = $1`,
      [list.id],
    );
    expect(row!.d).toBe(10);
    expect(order.map((item) => item.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('keeps the count right when items are added and removed at the same time', async () => {
    const owner = await signup(ctx().app);
    const { list, items } = await listOfFilms(owner, 6);
    const fresh = await Promise.all(Array.from({ length: 6 }, () => works.film()));
    await Promise.all([
      ...items.map((item) => as(owner).del(`/v1/lists/${list.id}/items/${item}`)),
      ...fresh.map((mediaId) => as(owner).post(`/v1/lists/${list.id}/items`, { mediaId })),
    ]);
    const [row] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM list_items WHERE list_id = $1`,
      [list.id],
    );
    expect(row!.n).toBe(6);
    expect((await getList(owner, list.id)).itemCount).toBe(6);
    expect(await ctx().app.services.lists.maintain()).toBe(0);
  });

  it('counts parallel likes exactly', async () => {
    const owner = await signup(ctx().app);
    const list = await makeList(owner);
    const fans = await Promise.all(Array.from({ length: 10 }, () => signup(ctx().app)));
    await Promise.all(
      fans.flatMap((fan) => [
        as(fan).post(`/v1/lists/${list.id}/like`),
        as(fan).post(`/v1/lists/${list.id}/like`),
      ]),
    );
    expect((await getList(null, list.id)).likeCount).toBe(10);
    await Promise.all(fans.slice(0, 4).map((fan) => as(fan).del(`/v1/lists/${list.id}/like`)));
    expect((await getList(null, list.id)).likeCount).toBe(6);
    expect(await ctx().app.services.lists.maintain()).toBe(0);
  });
});

describe('likes and saves', () => {
  it('likes and unlikes idempotently, not your own, not signed out', async () => {
    const [owner, fan] = [await signup(ctx().app), await signup(ctx().app)];
    const list = await makeList(owner);
    const like = () => as(fan).post(`/v1/lists/${list.id}/like`);
    expect((await like()).json()).toEqual({ liked: true, likeCount: 1 });
    expect((await like()).json()).toEqual({ liked: true, likeCount: 1 });
    expect(await getList(fan, list.id)).toMatchObject({ likedByMe: true, likeCount: 1 });
    expect(await getList(null, list.id)).toMatchObject({ likedByMe: false, likeCount: 1 });
    expect((await as(fan).del(`/v1/lists/${list.id}/like`)).json()).toEqual({
      liked: false,
      likeCount: 0,
    });
    expect((await as(fan).del(`/v1/lists/${list.id}/like`)).json()).toEqual({
      liked: false,
      likeCount: 0,
    });
    const own = await as(owner).post(`/v1/lists/${list.id}/like`);
    expect(own.statusCode).toBe(400);
    expect(errorOf(own).code).toBe('own_content');
    expect((await as(null).post(`/v1/lists/${list.id}/like`)).statusCode).toBe(401);
    expect((await as(fan).post(`/v1/lists/${MISSING}/like`)).statusCode).toBe(404);
  });

  it('lets someone take back a like after the list became private or they were blocked', async () => {
    const [owner, fan] = [await signup(ctx().app), await signup(ctx().app)];
    const list = await makeList(owner);
    await as(fan).post(`/v1/lists/${list.id}/like`);
    await as(owner).post(`/v1/users/${fan.username}/block`);
    expect((await as(fan).post(`/v1/lists/${list.id}/like`)).statusCode).toBe(404);
    expect((await as(fan).del(`/v1/lists/${list.id}/like`)).json()).toEqual({
      liked: false,
      likeCount: 0,
    });
  });

  it('saves a list for later, privately, and shows it on the saved page', async () => {
    const [owner, fan, other] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    const [one, two] = [
      await makeList(owner, { title: 'One' }),
      await makeList(owner, { title: 'Two' }),
    ];
    expect((await as(fan).post(`/v1/lists/${one.id}/save`)).json()).toEqual({
      saved: true,
      saveCount: 1,
    });
    expect((await as(fan).post(`/v1/lists/${one.id}/save`)).json()).toEqual({
      saved: true,
      saveCount: 1,
    });
    await as(fan).post(`/v1/lists/${two.id}/save`);
    await as(other).post(`/v1/lists/${one.id}/save`);
    const saved = (await as(fan).get('/v1/me/saved-lists')).json<Page<List>>();
    expect(saved.items.map((list) => list.id)).toEqual([two.id, one.id]);
    expect(saved.items.every((list) => list.savedByMe)).toBe(true);
    expect((await getList(null, one.id)).saveCount).toBe(2);
    expect(
      (await as(other).get('/v1/me/saved-lists')).json<Page<List>>().items.map((list) => list.id),
    ).toEqual([one.id]);
    const own = await as(owner).post(`/v1/lists/${one.id}/save`);
    expect(errorOf(own).code).toBe('own_content');
    expect((await as(null).get('/v1/me/saved-lists')).statusCode).toBe(401);

    // Paging.
    const page = (await as(fan).get('/v1/me/saved-lists?limit=1')).json<Page<List>>();
    expect(page.items.map((list) => list.id)).toEqual([two.id]);
    const rest = (await as(fan).get(`/v1/me/saved-lists?limit=1&cursor=${page.nextCursor}`)).json<
      Page<List>
    >();
    expect(rest.items.map((list) => list.id)).toEqual([one.id]);
    expect(rest.nextCursor).toBeNull();

    // A list that goes private leaves the saved page, but can still be un-saved.
    await as(owner).patch(`/v1/lists/${one.id}`, { visibility: 'private' });
    expect(
      (await as(fan).get('/v1/me/saved-lists')).json<Page<List>>().items.map((list) => list.id),
    ).toEqual([two.id]);
    expect((await as(fan).del(`/v1/lists/${one.id}/save`)).json()).toEqual({
      saved: false,
      saveCount: 1,
    });
    expect((await as(fan).del(`/v1/lists/${one.id}/save`)).statusCode).toBe(200);
  });
});

describe('finding lists', () => {
  it('shows an owner all their lists and others only the public ones, newest first', async () => {
    const [owner, stranger] = [await signup(ctx().app), await signup(ctx().app)];
    const open = await makeList(owner, { title: 'Open' });
    const link = await makeList(owner, { title: 'Link only', visibility: 'unlisted' });
    const secret = await makeList(owner, { title: 'Secret', visibility: 'private' });
    const newest = await makeList(owner, { title: 'Newest' });
    const ids = async (viewer: SignedUpUser | null, query = '') =>
      (await as(viewer).get(`/v1/users/${owner.username}/lists${query}`))
        .json<Page<List>>()
        .items.map((list) => list.id);
    expect(await ids(owner)).toEqual([newest.id, secret.id, link.id, open.id]);
    expect(await ids(stranger)).toEqual([newest.id, open.id]);
    expect(await ids(null)).toEqual([newest.id, open.id]);
    // Unlisted is still reachable by link.
    expect((await as(stranger).get(`/v1/users/${owner.username}/lists/link-only`)).statusCode).toBe(
      200,
    );
    expect((await as(stranger).get(`/v1/lists/${link.id}`)).statusCode).toBe(200);
    expect((await as(stranger).get(`/v1/lists/${secret.id}`)).statusCode).toBe(404);
    expect((await as(stranger).get(`/v1/users/${owner.username}/lists/secret`)).statusCode).toBe(
      404,
    );
    expect((await as(stranger).get(`/v1/lists/${secret.id}/items`)).statusCode).toBe(404);
    expect((await as(owner).get(`/v1/lists/${secret.id}/items`)).statusCode).toBe(200);
    // Paging.
    const first = (await as(owner).get(`/v1/users/${owner.username}/lists?limit=3`)).json<
      Page<List>
    >();
    expect(first.items).toHaveLength(3);
    expect(await ids(owner, `?limit=3&cursor=${first.nextCursor}`)).toEqual([open.id]);
    expect(
      (await as(owner).get(`/v1/users/${owner.username}/lists?cursor=nonsense`)).statusCode,
    ).toBe(400);
    expect((await as(null).get('/v1/users/nobody_here/lists')).statusCode).toBe(404);
  });

  it('can order by most liked and does not accept a cursor from the other order', async () => {
    const owner = await signup(ctx().app);
    const fans = await Promise.all(Array.from({ length: 3 }, () => signup(ctx().app)));
    const [a, b, c] = [
      await makeList(owner, { title: 'A' }),
      await makeList(owner, { title: 'B' }),
      await makeList(owner, { title: 'C' }),
    ];
    for (const fan of fans) await as(fan).post(`/v1/lists/${a.id}/like`);
    await as(fans[0]!).post(`/v1/lists/${b.id}/like`);
    const popular = await as(null).get(`/v1/users/${owner.username}/lists?sort=popular&limit=2`);
    const first = popular.json<Page<List>>();
    expect(first.items.map((list) => list.id)).toEqual([a.id, b.id]);
    const second = (
      await as(null).get(
        `/v1/users/${owner.username}/lists?sort=popular&limit=2&cursor=${first.nextCursor}`,
      )
    ).json<Page<List>>();
    expect(second.items.map((list) => list.id)).toEqual([c.id]);
    expect(
      (
        await as(null).get(
          `/v1/users/${owner.username}/lists?sort=recent&cursor=${first.nextCursor}`,
        )
      ).statusCode,
    ).toBe(400);
    expect((await as(null).get(`/v1/users/${owner.username}/lists?sort=bogus`)).statusCode).toBe(
      400,
    );
  });

  it('lists the public lists that contain a work, most liked first', async () => {
    const [one, two, fan] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    const film = await works.film();
    const [quiet, loud, link, secret] = [
      await makeList(one, { title: 'Quiet' }),
      await makeList(two, { title: 'Loud' }),
      await makeList(one, { title: 'Link', visibility: 'unlisted' }),
      await makeList(two, { title: 'Secret', visibility: 'private' }),
    ];
    const without = await makeList(one, { title: 'Without it' });
    for (const list of [quiet, loud, link, secret])
      await addItem(list.owner.id === one.id ? one : two, list.id, { mediaId: film });
    await addItem(one, without.id, { mediaId: await works.film() });
    await as(fan).post(`/v1/lists/${loud.id}/like`);
    const ids = async (viewer: SignedUpUser | null, query = '') =>
      (await as(viewer).get(`/v1/media/${film}/lists${query}`))
        .json<Page<List>>()
        .items.map((list) => list.id);
    expect(await ids(null)).toEqual([loud.id, quiet.id]);
    expect(await ids(one)).toEqual([loud.id, quiet.id]);
    expect(await ids(null, '?sort=recent')).toEqual([loud.id, quiet.id]);
    const page = (await as(null).get(`/v1/media/${film}/lists?limit=1`)).json<Page<List>>();
    expect(page.items.map((list) => list.id)).toEqual([loud.id]);
    expect(await ids(null, `?limit=1&cursor=${page.nextCursor}`)).toEqual([quiet.id]);
    expect((await as(null).get(`/v1/media/${MISSING}/lists`)).statusCode).toBe(404);
    // A work the catalog hides has no public lists either.
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [film]);
    expect((await as(null).get(`/v1/media/${film}/lists`)).statusCode).toBe(404);
  });

  it('gives the owner their lists for an "add to list" picker, marking the item that holds a work', async () => {
    const owner = await signup(ctx().app);
    const film = await works.film();
    const [older, newer, without] = [
      await makeList(owner, { title: 'Older' }),
      await makeList(owner, { title: 'Newer', visibility: 'private' }),
      await makeList(owner, { title: 'Without' }),
    ];
    const held = await addItem(owner, older.id, { mediaId: film });
    // The latest change comes first: `newer` was only created, `older` then got an item,
    // and adding to `without` moves that to the top.
    await addItem(owner, without.id, { mediaId: await works.film() });
    const res = await as(owner).get(`/v1/me/lists?mediaId=${film}`);
    const page = res.json<Page<MyListEntry>>();
    expect(page.items.map((entry) => [entry.list.id, entry.itemId])).toEqual([
      [without.id, null],
      [older.id, held.item.id],
      [newer.id, null],
    ]);
    const plain = (await as(owner).get('/v1/me/lists?limit=2')).json<Page<MyListEntry>>();
    expect(plain.items.map((entry) => entry.itemId)).toEqual([null, null]);
    const rest = (await as(owner).get(`/v1/me/lists?limit=2&cursor=${plain.nextCursor}`)).json<
      Page<MyListEntry>
    >();
    expect(rest.items.map((entry) => entry.list.id)).toEqual([newer.id]);
    expect((await as(null).get('/v1/me/lists')).statusCode).toBe(401);
    expect((await as(owner).get(`/v1/me/lists?mediaId=${MISSING}`)).statusCode).toBe(404);
  });
});

describe('counters', () => {
  it('repairs counters that have drifted, and only those', async () => {
    const [owner, fan] = [await signup(ctx().app), await signup(ctx().app)];
    const { list } = await listOfFilms(owner, 3);
    await as(fan).post(`/v1/lists/${list.id}/like`);
    await as(fan).post(`/v1/lists/${list.id}/save`);
    await as(fan).post(`/v1/lists/${list.id}/comments`, { body: 'Hi' });
    expect(await ctx().app.services.lists.maintain()).toBe(0);
    await sql(
      `UPDATE lists SET item_count = 9, like_count = 9, save_count = 9, comment_count = 9 WHERE id = $1`,
      [list.id],
    );
    expect(await ctx().app.services.lists.maintain()).toBeGreaterThanOrEqual(4);
    expect(await getList(fan, list.id)).toMatchObject({
      itemCount: 3,
      likeCount: 1,
      saveCount: 1,
      commentCount: 1,
    });
    expect(await ctx().app.services.lists.maintain()).toBe(0);
  });

  it("takes an erased account's likes, saves and comments out of other lists' counters", async () => {
    const [leaver, stayer] = [await signup(ctx().app), await signup(ctx().app)];
    const kept = await makeList(stayer, { title: 'Kept' });
    const mine = await makeList(leaver, { title: 'Going' });
    await addItem(leaver, mine.id, { mediaId: await works.film() });
    await as(leaver).post(`/v1/lists/${kept.id}/like`);
    await as(leaver).post(`/v1/lists/${kept.id}/save`);
    const comment = await as(stayer).post(`/v1/lists/${kept.id}/comments`, { body: 'Hello' });
    await as(leaver).post(`/v1/comments/${comment.json<{ id: string }>().id}/like`);
    await as(leaver).post(`/v1/lists/${kept.id}/comments`, { body: 'Leaving soon' });
    expect(await getList(null, kept.id)).toMatchObject({
      likeCount: 1,
      saveCount: 1,
      commentCount: 2,
    });

    expect((await as(leaver).post('/v1/me/delete', { password: leaver.password })).statusCode).toBe(
      202,
    );
    await sql(`UPDATE users SET deletion_requested_at = now() - interval '31 days' WHERE id = $1`, [
      leaver.id,
    ]);
    expect(await ctx().app.services.users.purgeDueAccounts()).toBeGreaterThanOrEqual(1);

    expect(await getList(null, kept.id)).toMatchObject({
      likeCount: 0,
      saveCount: 0,
      commentCount: 1,
    });
    expect((await as(null).get(`/v1/lists/${mine.id}`)).statusCode).toBe(404);
    const [row] = await sql<{ like_count: number }>(
      `SELECT like_count FROM comments WHERE id = $1`,
      [comment.json<{ id: string }>().id],
    );
    expect(row!.like_count).toBe(0);
    expect(await ctx().app.services.lists.maintain()).toBe(0);
  });
});
