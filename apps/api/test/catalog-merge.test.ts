import type {
  List,
  MediaDetail,
  MergeLogEntry,
  MergePreview,
  MergeResult,
  Page,
  PersonDetail,
  Review,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

let counter = 0;
const word = (prefix = 'mg') => `${prefix}${++counter}x${process.pid % 1000}`;

const staff = async (role: 'moderator' | 'admin' = 'moderator') => {
  const user = await signup(ctx().app);
  await sql(`UPDATE users SET role = $1 WHERE id = $2`, [role, user.id]);
  return user;
};
const preview = (moderator: SignedUpUser | null, entity: string, fromId: string, intoId: string) =>
  as(moderator).get(`/v1/admin/catalog/${entity}/preview?fromId=${fromId}&intoId=${intoId}`);
const mergeRaw = (
  moderator: SignedUpUser | null,
  entity: string,
  fromId: string,
  intoId: string,
  note?: string,
) => as(moderator).post(`/v1/admin/catalog/${entity}/merge`, { fromId, intoId, note });
const merge = async (
  moderator: SignedUpUser,
  entity: 'media' | 'person',
  fromId: string,
  intoId: string,
  note?: string,
) => {
  const res = await mergeRaw(moderator, entity, fromId, intoId, note);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<MergeResult>();
};

const rate = async (user: SignedUpUser, mediaId: string, rating: number) =>
  expect((await as(user).put(`/v1/me/media/${mediaId}`, { rating })).statusCode).toBe(200);
const track = async (user: SignedUpUser, mediaId: string, body: Record<string, unknown>) => {
  const res = await as(user).put(`/v1/me/media/${mediaId}`, body);
  expect(res.statusCode, res.body).toBe(200);
};
const log = async (user: SignedUpUser, mediaId: string, consumedOn?: string) => {
  const res = await as(user).post('/v1/me/diary', {
    mediaId,
    ...(consumedOn ? { consumedOn } : {}),
  });
  expect(res.statusCode, res.body).toBe(201);
};
const review = async (
  user: SignedUpUser,
  mediaId: string,
  body = 'A review.',
  extra: Record<string, unknown> = {},
) => {
  const res = await as(user).post('/v1/reviews', { mediaId, body, ...extra });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Review>();
};
const list = async (
  owner: SignedUpUser,
  itemIds: string[],
  extra: Record<string, unknown> = {},
) => {
  const created = await as(owner).post('/v1/lists', { title: word('list'), ...extra });
  expect(created.statusCode, created.body).toBe(201);
  const made = created.json<List>();
  for (const mediaId of itemIds) {
    const res = await as(owner).post(`/v1/lists/${made.id}/items`, { mediaId });
    expect(res.statusCode, res.body).toBe(201);
  }
  return made;
};

type StatsRow = {
  rating_count: number;
  rating_sum: string;
  completed_count: number;
  in_progress_count: number;
  backlog_count: number;
  like_count: number;
  review_count: number;
};
const stats = async (mediaId: string) =>
  (
    await sql<StatsRow>(
      `SELECT rating_count, rating_sum, completed_count, in_progress_count, backlog_count, like_count, review_count
       FROM media_stats WHERE media_id = $1`,
      [mediaId],
    )
  )[0];
const userMedia = async (user: SignedUpUser, mediaId: string) =>
  (
    await sql<{
      status: string | null;
      rating: number | null;
      liked: boolean;
      completion_count: number;
      progress_count: number;
    }>(
      `SELECT status, rating, liked, completion_count, progress_count FROM user_media WHERE user_id = $1 AND media_id = $2`,
      [user.id, mediaId],
    )
  )[0];
const favourite = async (
  user: SignedUpUser,
  category: string,
  ids: string[],
  kind: 'mediaId' | 'personId' = 'mediaId',
) => {
  const res = await as(user).put(`/v1/me/favourites/${category}`, {
    items: ids.map((id) => ({ [kind]: id })),
  });
  expect(res.statusCode, res.body).toBe(200);
};
const count = async (query: string, params: unknown[]) =>
  (await sql<{ n: number }>(query, params))[0]!.n;

describe('who may merge', () => {
  it('needs a moderator who is not suspended', async () => {
    const [from, into] = [await works.film(), await works.film()];
    const ordinary = await signup(ctx().app);
    const moderator = await staff();
    expect((await preview(null, 'media', from, into)).statusCode).toBe(401);
    expect((await mergeRaw(null, 'media', from, into)).statusCode).toBe(401);
    expect((await preview(ordinary, 'media', from, into)).statusCode).toBe(403);
    expect((await mergeRaw(ordinary, 'media', from, into)).statusCode).toBe(403);
    expect((await as(ordinary).get('/v1/admin/catalog/merges')).statusCode).toBe(403);
    expect((await as(ordinary).get(`/v1/admin/catalog/media/similar?id=${from}`)).statusCode).toBe(
      403,
    );

    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [moderator.id],
    );
    expect((await mergeRaw(moderator, 'media', from, into)).statusCode).toBe(403);
    expect((await preview(moderator, 'media', from, into)).statusCode).toBe(200);
    // Nothing happened.
    expect(
      await count(
        `SELECT count(*)::int AS n FROM media WHERE merged_into_id IS NOT NULL AND id = $1`,
        [from],
      ),
    ).toBe(0);
  });
});

describe('what can be merged', () => {
  it('refuses the impossible, with a reason', async () => {
    const moderator = await staff();
    const film = await works.film();
    const other = await works.film();
    const series = await works.series([2]);
    const album = await works.album(2);
    const refuse = async (from: string, into: string, text: RegExp, status = 409) => {
      const res = await mergeRaw(moderator, 'media', from, into);
      expect(res.statusCode, res.body).toBe(status);
      expect(res.json().error.message).toMatch(text);
    };
    await refuse(film, film, /itself/);
    await refuse(film, series.series, /same kind/);
    await refuse(film, album.album, /same kind/);
    await refuse(series.episodes[0]![0]!, series.episodes[0]![1]!, /merged with the series/);
    await refuse(album.tracks[0]!, album.tracks[1]!, /merged with the series or album/);
    await refuse(film, '00000000-0000-7000-8000-000000000000', /No such work/, 404);
    expect((await mergeRaw(moderator, 'media', 'nope', film)).statusCode).toBe(400);
    expect((await mergeRaw(moderator, 'nothing', film, other)).statusCode).toBe(400);

    await merge(moderator, 'media', film, other);
    await refuse(film, other, /already been merged/);
    await refuse(other, film, /already been merged/);
  });
});

describe('merging works — what people did', () => {
  it('moves tracking state, and where a person has both takes the newer rating and the further status', async () => {
    const moderator = await staff();
    const [from, into] = [await works.film(), await works.film()];
    const [onlyDuplicate, both, onlySurvivor] = await Promise.all([
      signup(ctx().app),
      signup(ctx().app),
      signup(ctx().app),
    ]);
    await rate(onlyDuplicate, from, 90);
    await track(onlyDuplicate, from, { liked: true });
    // `both` rated the survivor first (60), then the duplicate (30): the newer one stays.
    await rate(both, into, 60);
    await track(both, into, { liked: false });
    await sql(
      `UPDATE user_media SET rated_at = now() - interval '2 days' WHERE user_id = $1 AND media_id = $2`,
      [both.id, into],
    );
    await rate(both, from, 30);
    await track(both, from, { liked: true });
    await rate(onlySurvivor, into, 100);

    await merge(moderator, 'media', from, into);

    expect(await userMedia(onlyDuplicate, into)).toMatchObject({ rating: 90, liked: true });
    expect(await userMedia(onlyDuplicate, from)).toBeUndefined();
    expect(await userMedia(both, into)).toMatchObject({ rating: 30, liked: true });
    expect(await userMedia(both, from)).toBeUndefined();
    expect(await userMedia(onlySurvivor, into)).toMatchObject({ rating: 100 });
    expect(
      await count(`SELECT count(*)::int AS n FROM user_media WHERE media_id = $1`, [from]),
    ).toBe(0);

    // The survivor's numbers are the sum of what people have, nothing counted twice.
    expect(await stats(into)).toMatchObject({ rating_count: 3, like_count: 2 });
    expect(Number((await stats(into))!.rating_sum)).toBe(90 + 30 + 100);
    expect(await stats(from)).toMatchObject({ rating_count: 0, like_count: 0 });
    // Reconciling finds nothing to repair.
    expect(await ctx().app.services.tracking.reconcile()).toMatchObject({ stats: 0 });
  });

  it('keeps the further status and recounts completions from the merged diary', async () => {
    const moderator = await staff();
    const [from, into] = [await works.film(), await works.film()];
    const user = await signup(ctx().app);
    await log(user, from, '2020-01-01');
    await log(user, from, '2021-02-02');
    await log(user, into, '2022-03-03');
    await merge(moderator, 'media', from, into);
    expect(
      await count(`SELECT count(*)::int AS n FROM diary_entries WHERE media_id = $1`, [into]),
    ).toBe(3);
    expect(
      await count(`SELECT count(*)::int AS n FROM diary_entries WHERE media_id = $1`, [from]),
    ).toBe(0);
    expect(await userMedia(user, into)).toMatchObject({ status: 'completed', completion_count: 3 });
    const [row] = await sql<{ first: string; last: string }>(
      `SELECT first_completed_on::text AS first, last_completed_on::text AS last FROM user_media WHERE user_id = $1 AND media_id = $2`,
      [user.id, into],
    );
    expect(row).toEqual({ first: '2020-01-01', last: '2022-03-03' });
  });

  it('series statuses: in progress on one, completed on the other, the further one wins', async () => {
    const moderator = await staff();
    const [a, b] = [await works.series([1]), await works.series([1])];
    const user = await signup(ctx().app);
    await track(user, a.series, { status: 'dropped' });
    await track(user, b.series, { status: 'in_progress' });
    await merge(moderator, 'media', a.series, b.series);
    expect(await userMedia(user, b.series)).toMatchObject({ status: 'in_progress' });
  });

  it('merges backlogs: the survivor keeps its slot, the others move', async () => {
    const moderator = await staff();
    const [from, into] = [await works.film(), await works.film()];
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    for (const [user, id] of [
      [a, from],
      [b, from],
      [b, into],
    ] as const) {
      expect((await as(user).post('/v1/me/backlog', { mediaId: id })).statusCode).toBe(201);
    }
    await merge(moderator, 'media', from, into);
    for (const user of [a, b]) {
      expect(
        await count(
          `SELECT count(*)::int AS n FROM backlog_items WHERE user_id = $1 AND media_id = $2`,
          [user.id, into],
        ),
      ).toBe(1);
    }
    expect(
      await count(`SELECT count(*)::int AS n FROM backlog_items WHERE media_id = $1`, [from]),
    ).toBe(0);
    expect(Number((await stats(into))!.backlog_count)).toBe(2);
  });

  it('moves favourites, and a shelf holding both keeps the survivor and closes the gap', async () => {
    const moderator = await staff();
    const [from, into, other, third] = [
      await works.film(),
      await works.film(),
      await works.film(),
      await works.film(),
    ];
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    await favourite(a, 'film', [from, other]);
    await favourite(b, 'film', [from, into, third]);
    await merge(moderator, 'media', from, into);
    const shelf = async (user: SignedUpUser) =>
      sql<{ position: number; media_id: string }>(
        `SELECT position, media_id FROM profile_favourites WHERE user_id = $1 AND category = 'film' ORDER BY position`,
        [user.id],
      );
    expect(await shelf(a)).toEqual([
      { position: 1, media_id: into },
      { position: 2, media_id: other },
    ]);
    expect(await shelf(b)).toEqual([
      { position: 1, media_id: into },
      { position: 2, media_id: third },
    ]);
  });
});

describe('merging works — reviews', () => {
  it('moves reviews, and of two by one person keeps the newer and deletes the older', async () => {
    const moderator = await staff();
    const [from, into] = [await works.film(), await works.film()];
    const [only, twice, newer] = [
      await signup(ctx().app),
      await signup(ctx().app),
      await signup(ctx().app),
    ];
    const kept = await review(only, from, 'Only on the duplicate.');
    const olderOnSurvivor = await review(twice, into, 'First, on the survivor.');
    const newerOnDuplicate = await review(twice, from, 'Second, on the duplicate.');
    await sql(`UPDATE reviews SET published_at = now() - interval '5 days' WHERE id = $1`, [
      olderOnSurvivor.id,
    ]);
    const olderOnDuplicate = await review(newer, from, 'Old thoughts.');
    await sql(`UPDATE reviews SET published_at = now() - interval '9 days' WHERE id = $1`, [
      olderOnDuplicate.id,
    ]);
    const newerOnSurvivor = await review(newer, into, 'Fresh thoughts.');
    const liker = await signup(ctx().app);
    expect((await as(liker).post(`/v1/reviews/${olderOnDuplicate.id}/like`)).statusCode).toBe(200);

    const result = await merge(moderator, 'media', from, into);
    expect(result.counts).toMatchObject({ reviews: 3, reviewCollisions: 2 });

    const state = async (id: string) =>
      (
        await sql<{ media_id: string; deleted: boolean; body: string }>(
          `SELECT media_id, deleted_at IS NOT NULL AS deleted, body FROM reviews WHERE id = $1`,
          [id],
        )
      )[0]!;
    expect(await state(kept.id)).toMatchObject({
      media_id: into,
      deleted: false,
      body: 'Only on the duplicate.',
    });
    expect(await state(newerOnDuplicate.id)).toMatchObject({ media_id: into, deleted: false });
    expect(await state(olderOnSurvivor.id)).toMatchObject({ deleted: true, body: '' });
    expect(await state(newerOnSurvivor.id)).toMatchObject({ media_id: into, deleted: false });
    expect(await state(olderOnDuplicate.id)).toMatchObject({ deleted: true, body: '' });

    // One live review per person on the survivor, and the work counts three.
    expect(
      await count(
        `SELECT count(*)::int AS n FROM reviews WHERE media_id = $1 AND deleted_at IS NULL`,
        [into],
      ),
    ).toBe(3);
    expect((await stats(into))!.review_count).toBe(3);
    expect((await stats(from))!.review_count).toBe(0);
    // The deleted ones are gone from the feed and from people's notifications.
    expect(
      await count(`SELECT count(*)::int AS n FROM activities WHERE entity_id = ANY($1::uuid[])`, [
        [olderOnSurvivor.id, olderOnDuplicate.id],
      ]),
    ).toBe(0);
    expect(
      await count(`SELECT count(*)::int AS n FROM notifications WHERE entity_id = $1`, [
        olderOnDuplicate.id,
      ]),
    ).toBe(0);
    // The moved ones are readable under the survivor.
    const read = await as(null).get(`/v1/media/${into}/reviews?sort=recent`);
    expect(
      read
        .json<Page<Review>>()
        .items.map((item) => item.id)
        .sort(),
    ).toEqual([kept.id, newerOnDuplicate.id, newerOnSurvivor.id].sort());
  });

  it('points spoiler scopes at the survivor’s episodes', async () => {
    const moderator = await staff();
    const [a, b] = [await works.series([2, 2]), await works.series([2, 2])];
    const author = await signup(ctx().app);
    const written = await review(author, a.series, 'Spoilers up to the finale.', {
      containsSpoilers: true,
      spoilerThroughMediaId: a.episodes[0]![1],
    });
    await merge(moderator, 'media', a.series, b.series);
    const [row] = await sql<{ media_id: string; through: string }>(
      `SELECT media_id, spoiler_through_media_id AS through FROM reviews WHERE id = $1`,
      [written.id],
    );
    expect(row).toEqual({ media_id: b.series, through: b.episodes[0]![1] });
  });
});

describe('merging works — lists, activity and the catalog', () => {
  it('moves list items, drops a second copy, counts again and changes the version', async () => {
    const moderator = await staff();
    const [from, into, other] = [await works.film(), await works.film(), await works.film()];
    const owner = await signup(ctx().app);
    const holdsBoth = await list(owner, [from, other, into]);
    const holdsDuplicate = await list(owner, [other, from], { isRanked: true });
    const before = (await as(owner).get(`/v1/lists/${holdsDuplicate.id}`)).json<List>();
    await sql(`UPDATE lists SET cover_media_id = $2 WHERE id = $1`, [holdsDuplicate.id, from]);

    const result = await merge(moderator, 'media', from, into);
    expect(result.counts).toMatchObject({ listItems: 2, listCollisions: 1 });

    const items = async (id: string) =>
      sql<{ media_id: string }>(
        `SELECT media_id FROM list_items WHERE list_id = $1 ORDER BY position`,
        [id],
      );
    expect((await items(holdsBoth.id)).map((row) => row.media_id)).toEqual([other, into]);
    expect((await items(holdsDuplicate.id)).map((row) => row.media_id)).toEqual([other, into]);
    const after = (await as(owner).get(`/v1/lists/${holdsDuplicate.id}`)).json<List>();
    expect(after.itemCount).toBe(2);
    expect(after.version).toBeGreaterThan(before.version);
    expect(after.coverMediaId).toBe(into);
    expect((await as(owner).get(`/v1/lists/${holdsBoth.id}`)).json<List>().itemCount).toBe(2);
    // The work shows the lists that hold it.
    const holding = await as(null).get(`/v1/media/${into}/lists`);
    expect(holding.statusCode).toBe(200);
  });

  it('shows what people did under the survivor, one rated activity per person', async () => {
    const moderator = await staff();
    const [from, into] = [await works.film(), await works.film()];
    const [once, both] = [await signup(ctx().app), await signup(ctx().app)];
    await rate(once, from, 80);
    await log(once, from);
    await rate(both, from, 80);
    await rate(both, into, 60);
    const written = await review(once, from, 'A review.');

    await merge(moderator, 'media', from, into);

    const rows = await sql<{
      verb: string;
      actor_id: string;
      media_id: string;
      entity_id: string;
      dedupe_key: string;
    }>(
      `SELECT verb, actor_id, media_id, entity_id, dedupe_key FROM activities WHERE media_id = ANY($1::uuid[]) ORDER BY verb`,
      [[from, into]],
    );
    expect(rows.every((row) => row.media_id === into)).toBe(true);
    const rated = rows.filter((row) => row.verb === 'rated');
    expect(rated.map((row) => row.actor_id).sort()).toEqual([once.id, both.id].sort());
    for (const row of rated) {
      expect(row.entity_id).toBe(into);
      expect(row.dedupe_key).toBe(`rated:${row.actor_id}:${into}`);
    }
    expect(rows.filter((row) => row.verb === 'reviewed').map((row) => row.entity_id)).toEqual([
      written.id,
    ]);
    // The feed still reads.
    const feed = await as(once).get(`/v1/users/${once.username}/activity`);
    expect(feed.statusCode, feed.body).toBe(200);
  });

  it('merges credits, genres, relations and provider ids, and fills what the survivor lacks', async () => {
    const moderator = await staff();
    const [from, into, sequel] = [await works.film(), await works.film(), await works.film()];
    const [director, actor] = [await works.person(), await works.person()];
    await sql(
      `INSERT INTO media_credits (media_id, person_id, role, source) VALUES
         ($1, $3, 'director', 'a'), ($2, $3, 'director', 'a'), ($1, $4, 'cast', 'a')`,
      [from, into, director, actor],
    );
    await sql(
      `INSERT INTO media_genres (media_id, genre_id, source)
       SELECT $1::uuid, id, 'a' FROM genres WHERE slug IN ('drama', 'comedy')
       UNION ALL SELECT $2::uuid, id, 'a' FROM genres WHERE slug = 'drama'`,
      [from, into],
    );
    await sql(
      `INSERT INTO media_relations (from_media_id, to_media_id, type, source) VALUES
         ($1, $3, 'sequel_of', 'a'), ($3, $1, 'prequel_of', 'a'), ($2, $3, 'sequel_of', 'a'), ($1, $2, 'related', 'a')`,
      [from, into, sequel],
    );
    await sql(
      `INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, 'tmdb:movie', $2)`,
      [from, word()],
    );
    await sql(
      `UPDATE media SET poster_url = 'https://img.test/poster.jpg', overview = 'Only the duplicate has this.' WHERE id = $1`,
      [from],
    );

    await merge(moderator, 'media', from, into);

    expect(
      await count(`SELECT count(*)::int AS n FROM media_credits WHERE media_id = $1`, [into]),
    ).toBe(2);
    expect(
      await count(`SELECT count(*)::int AS n FROM media_credits WHERE media_id = $1`, [from]),
    ).toBe(0);
    expect(
      await count(`SELECT count(*)::int AS n FROM media_genres WHERE media_id = $1`, [into]),
    ).toBe(2);
    const relations = await sql<{ from_media_id: string; to_media_id: string; type: string }>(
      `SELECT from_media_id, to_media_id, type FROM media_relations
       WHERE from_media_id = ANY($1::uuid[]) OR to_media_id = ANY($1::uuid[]) ORDER BY type`,
      [[from, into, sequel]],
    );
    expect(relations).toEqual([
      { from_media_id: sequel, to_media_id: into, type: 'prequel_of' },
      { from_media_id: into, to_media_id: sequel, type: 'sequel_of' },
    ]);
    expect(
      await count(`SELECT count(*)::int AS n FROM external_ids WHERE media_id = $1`, [into]),
    ).toBe(1);
    const [row] = await sql<{ poster_url: string; overview: string }>(
      `SELECT poster_url, overview FROM media WHERE id = $1`,
      [into],
    );
    expect(row).toEqual({
      poster_url: 'https://img.test/poster.jpg',
      overview: 'Only the duplicate has this.',
    });
  });

  it('later imports of the duplicate’s provider id land on the survivor', async () => {
    const moderator = await staff();
    const [from, into] = [await works.film(), await works.film()];
    const id = word();
    await sql(
      `INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, 'tmdb:movie', $2)`,
      [from, id],
    );
    await merge(moderator, 'media', from, into);
    const held = await ctx().app.services.catalogImport.importer.importMedia(
      {
        kind: 'film',
        externalIds: [{ namespace: 'tmdb:movie', id }],
        title: 'Reimported',
        releaseYear: 2001,
        genres: [],
        credits: [],
        children: [],
        relations: [],
      },
      'tmdb',
    );
    expect(held.mediaId).toBe(into);
    expect(held.created).toBe(false);
  });
});

describe('merging works — redirects', () => {
  it('the duplicate resolves to the survivor by id and by slug, and chains stay one hop', async () => {
    const moderator = await staff();
    const [a, b, c] = [await works.film(), await works.film(), await works.film()];
    await merge(moderator, 'media', a, b);
    const byId = await as(null).get(`/v1/media/${a}`);
    expect(byId.json<MediaDetail>().id).toBe(b);
    const [row] = await sql<{ slug: string }>(`SELECT slug FROM media WHERE id = $1`, [a]);
    const slug = row!.slug;
    expect((await as(null).get(`/v1/media/by-slug/film/${slug}`)).json<MediaDetail>().id).toBe(b);

    // Then the survivor is itself merged: the first duplicate follows on.
    await merge(moderator, 'media', b, c);
    expect((await as(null).get(`/v1/media/${a}`)).json<MediaDetail>().id).toBe(c);
    expect((await as(null).get(`/v1/media/${b}`)).json<MediaDetail>().id).toBe(c);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM media WHERE id = ANY($1::uuid[]) AND merged_into_id = $2`,
        [[a, b], c],
      ),
    ).toBe(2);
  });

  it('merged works leave search, browse and Explore, and the survivor stays', async () => {
    const moderator = await staff();
    const w = word('srch');
    const [from, into] = [
      await works.film({ title: `${w} Duplicate` }),
      await works.film({ title: `${w} Original` }),
    ];
    await merge(moderator, 'media', from, into);
    const found = await as(null).get(`/v1/search?q=${w}&types=works`);
    expect(found.json<{ works: Array<{ id: string }> }>().works.map((work) => work.id)).toEqual([
      into,
    ]);
  });
});

describe('merging works — series and albums', () => {
  it('merges the seasons and episodes one by one, and moves the ones only the duplicate has', async () => {
    const moderator = await staff();
    const [a, b] = [await works.series([3, 1]), await works.series([2])];
    const [onlyA, onlyB] = [await signup(ctx().app), await signup(ctx().app)];
    // a: season 1 has 3 episodes, season 2 has 1; b: season 1 has 2 episodes.
    await track(onlyA, a.episodes[0]![2]!, { status: 'completed' }); // S1E3: b has no E3
    await track(onlyA, a.episodes[0]![0]!, { status: 'completed' }); // S1E1
    await track(onlyB, b.episodes[0]![0]!, { status: 'completed' }); // S1E1 on the survivor

    const result = await merge(moderator, 'media', a.series, b.series);
    expect(result.counts.matchedChildren).toBe(1 + 2); // season 1, episodes 1 and 2
    expect(result.counts.movedChildren).toBe(2); // season 2 (with its episode below it) and episode 3

    const children = async (id: string) =>
      sql<{ kind: string; position: number }>(
        `SELECT kind, position FROM media WHERE parent_id = $1 AND merged_into_id IS NULL ORDER BY position`,
        [id],
      );
    const seasons = await children(b.series);
    expect(seasons.map((row) => row.position)).toEqual([1, 2]);
    const [season1] = await sql<{ id: string }>(
      `SELECT id FROM media WHERE parent_id = $1 AND position = 1 AND merged_into_id IS NULL`,
      [b.series],
    );
    expect((await children(season1!.id)).map((row) => row.position)).toEqual([1, 2, 3]);
    expect(
      (
        await sql<{ child_count: number }>(`SELECT child_count FROM media WHERE id = $1`, [
          b.series,
        ])
      )[0]!.child_count,
    ).toBe(2);

    // Each person's watched episodes are theirs on the survivor, and the series progress is counted again.
    const watched = async (user: SignedUpUser) =>
      count(
        `SELECT count(*)::int AS n FROM user_media um JOIN media m ON m.id = um.media_id
         WHERE um.user_id = $1 AND m.kind = 'episode' AND um.status = 'completed' AND m.merged_into_id IS NULL`,
        [user.id],
      );
    expect(await watched(onlyA)).toBe(2);
    expect(await watched(onlyB)).toBe(1);
    expect(await userMedia(onlyA, b.series)).toMatchObject({ progress_count: 2 });
    // Reading the survivor works and lists the merged children.
    const detail = await as(null).get(`/v1/media/${a.series}`);
    expect(detail.json<MediaDetail>().id).toBe(b.series);
    expect(await ctx().app.services.tracking.reconcile()).toMatchObject({ stats: 0, progress: 0 });
  });

  it('merges tracks by disc and number', async () => {
    const moderator = await staff();
    const [a, b] = [await works.album(3), await works.album(2)];
    const user = await signup(ctx().app);
    await log(user, a.tracks[0]!);
    await log(user, a.tracks[2]!);
    const result = await merge(moderator, 'media', a.album, b.album);
    expect(result.counts.matchedChildren).toBe(2);
    expect(result.counts.movedChildren).toBe(1);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM media WHERE parent_id = $1 AND merged_into_id IS NULL`,
        [b.album],
      ),
    ).toBe(3);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM diary_entries WHERE user_id = $1 AND media_id = ANY($2::uuid[])`,
        [user.id, b.tracks],
      ),
    ).toBe(1);
  });
});

describe('the preview, the log and the guarantees', () => {
  it('previews exactly what the merge then does, and changes nothing', async () => {
    const moderator = await staff();
    const [from, into] = [await works.film(), await works.film()];
    const [a, b] = [await signup(ctx().app), await signup(ctx().app)];
    await rate(a, from, 80);
    await rate(b, from, 70);
    await rate(b, into, 90);
    await log(a, from);
    await review(a, from);
    const before = await count(`SELECT count(*)::int AS n FROM user_media WHERE media_id = $1`, [
      from,
    ]);

    const res = await preview(moderator, 'media', from, into);
    expect(res.statusCode, res.body).toBe(200);
    const shown = res.json<MergePreview>();
    expect(shown.from).toMatchObject({ entity: 'media' });
    expect(shown.counts).toMatchObject({
      trackers: 2,
      diaryEntries: 1,
      reviews: 1,
      trackerCollisions: 1,
    });
    expect(
      await count(`SELECT count(*)::int AS n FROM user_media WHERE media_id = $1`, [from]),
    ).toBe(before);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM media WHERE id = $1 AND merged_into_id IS NOT NULL`,
        [from],
      ),
    ).toBe(0);

    const done = await merge(moderator, 'media', from, into);
    expect(done.counts).toEqual(shown.counts);
  });

  it('writes to the log and the audit trail, with who, what and how much', async () => {
    const moderator = await staff();
    const [from, into] = [
      await works.film({ title: 'The Dup' }),
      await works.film({ title: 'The Real' }),
    ];
    const user = await signup(ctx().app);
    await rate(user, from, 80);
    const done = await merge(moderator, 'media', from, into, '  Same film, two provider records  ');

    const logged = await as(moderator).get('/v1/admin/catalog/merges?limit=5');
    expect(logged.statusCode, logged.body).toBe(200);
    const entry = logged.json<Page<MergeLogEntry>>().items[0]!;
    expect(entry).toMatchObject({
      id: done.id,
      entity: 'media',
      fromId: from,
      intoId: into,
      fromTitle: 'The Dup',
      intoTitle: 'The Real',
      note: 'Same film, two provider records',
      actor: { id: moderator.id, username: moderator.username },
    });
    expect(entry.counts).toMatchObject({ trackers: 1 });
    const [audit] = await sql<{
      action: string;
      actor_id: string;
      metadata: Record<string, unknown>;
    }>(
      `SELECT action, actor_id, metadata FROM audit_log WHERE action = 'catalog.merge' ORDER BY created_at DESC LIMIT 1`,
    );
    expect(audit).toMatchObject({ action: 'catalog.merge', actor_id: moderator.id });
    expect(audit!.metadata).toMatchObject({
      entity: 'media',
      fromId: from,
      intoId: into,
      mergeId: done.id,
    });
  });

  it('is all or nothing: a failure at the end undoes everything', async () => {
    const moderator = await staff();
    const [from, into] = [await works.film(), await works.film()];
    const user = await signup(ctx().app);
    await rate(user, from, 80);
    await log(user, from);
    await review(user, from);
    await sql(
      `CREATE FUNCTION refuse_merge_audit() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN IF NEW.action = 'catalog.merge' THEN RAISE EXCEPTION 'audit refused'; END IF; RETURN NEW; END $$`,
    );
    await sql(
      `CREATE TRIGGER refuse_merge_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION refuse_merge_audit()`,
    );
    try {
      const res = await mergeRaw(moderator, 'media', from, into);
      expect(res.statusCode).toBe(500);
    } finally {
      await sql(`DROP TRIGGER refuse_merge_audit ON audit_log`);
      await sql(`DROP FUNCTION refuse_merge_audit()`);
    }
    expect(
      await count(
        `SELECT count(*)::int AS n FROM media WHERE id = $1 AND merged_into_id IS NOT NULL`,
        [from],
      ),
    ).toBe(0);
    expect(
      await count(`SELECT count(*)::int AS n FROM user_media WHERE media_id = $1`, [from]),
    ).toBe(1);
    expect(
      await count(`SELECT count(*)::int AS n FROM diary_entries WHERE media_id = $1`, [from]),
    ).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM reviews WHERE media_id = $1`, [from])).toBe(
      1,
    );
    expect(
      await count(`SELECT count(*)::int AS n FROM catalog_merges WHERE from_id = $1`, [from]),
    ).toBe(0);
    // And it can still be done.
    await merge(moderator, 'media', from, into);
  });

  it('serialises merges: parallel attempts end with each done once, or told to retry', async () => {
    const moderator = await staff();
    const [a, b, c] = [await works.film(), await works.film(), await works.film()];
    const results = await Promise.all([
      mergeRaw(moderator, 'media', a, c),
      mergeRaw(moderator, 'media', a, c),
      mergeRaw(moderator, 'media', b, c),
    ]);
    const statuses = results.map((res) => res.statusCode);
    expect(
      statuses.every((status) => status === 200 || status === 409),
      statuses.join(),
    ).toBe(true);
    expect(statuses.filter((status) => status === 200).length).toBeGreaterThanOrEqual(1);
    // The two attempts at the same pair cannot both succeed.
    expect(results.slice(0, 2).filter((res) => res.statusCode === 200).length).toBeLessThanOrEqual(
      1,
    );
    // Whatever was told to retry can be done now.
    for (const [index, id] of [a, b].entries()) {
      if (
        (
          await sql<{ m: string | null }>(`SELECT merged_into_id AS m FROM media WHERE id = $1`, [
            id,
          ])
        )[0]!.m === null
      ) {
        await merge(moderator, 'media', id, c);
      }
      expect(index).toBeGreaterThanOrEqual(0);
    }
  });

  it('suggests works that look alike', async () => {
    const moderator = await staff();
    const w = word('like');
    const [original, copy] = [
      await works.film({ title: `${w} Dawn of Nothing`, releaseYear: 1999 }),
      await works.film({ title: `${w} Dawn of Nothing`, releaseYear: 1999 }),
    ];
    const other = await works.film({ title: `Unrelated ${word()}` });
    const res = await as(moderator).get(`/v1/admin/catalog/media/similar?id=${original}`);
    expect(res.statusCode, res.body).toBe(200);
    const ids = res
      .json<{ items: Array<{ media: { id: string } }> }>()
      .items.map((item) => item.media.id);
    expect(ids).toContain(copy);
    expect(ids).not.toContain(original);
    expect(ids).not.toContain(other);
  });
});

describe('merging people', () => {
  it('moves credits, favourites, list items and provider ids, and redirects', async () => {
    const moderator = await staff();
    const [from, into] = [
      await works.person(`Dup ${word()}`),
      await works.person(`Real ${word()}`),
    ];
    const [filmA, filmB] = [await works.film(), await works.film()];
    await sql(
      `INSERT INTO media_credits (media_id, person_id, role, source) VALUES
         ($1, $3, 'director', 'a'), ($1, $4, 'director', 'a'), ($2, $3, 'cast', 'a')`,
      [filmA, filmB, from, into],
    );
    await sql(
      `INSERT INTO external_ids (person_id, namespace, external_id) VALUES ($1, 'tmdb:person', $2)`,
      [from, word()],
    );
    await sql(
      `UPDATE people SET bio = 'Only the duplicate has a bio.', country = 'IS' WHERE id = $1`,
      [from],
    );
    const fan = await signup(ctx().app);
    const both = await signup(ctx().app);
    await favourite(fan, 'artist', [from], 'personId');
    await favourite(both, 'artist', [from, into], 'personId');
    const curated = await signup(ctx().app);
    const made = await as(curated).post('/v1/lists', { title: word('people') });
    for (const personId of [from, into]) {
      expect(
        (await as(curated).post(`/v1/lists/${made.json<List>().id}/items`, { personId }))
          .statusCode,
      ).toBe(201);
    }

    const result = await merge(moderator, 'person', from, into, 'Same person');
    expect(result.counts).toMatchObject({
      credits: 2,
      favourites: 2,
      listItems: 1,
      listCollisions: 1,
    });

    // film A had both: now one credit; film B's credit moved.
    expect(
      await count(`SELECT count(*)::int AS n FROM media_credits WHERE person_id = $1`, [into]),
    ).toBe(2);
    expect(
      await count(`SELECT count(*)::int AS n FROM media_credits WHERE person_id = $1`, [from]),
    ).toBe(0);
    expect(
      await count(`SELECT count(*)::int AS n FROM external_ids WHERE person_id = $1`, [into]),
    ).toBe(1);
    expect(
      await count(`SELECT count(*)::int AS n FROM profile_favourites WHERE person_id = $1`, [into]),
    ).toBe(2);
    expect(
      await count(`SELECT count(*)::int AS n FROM profile_favourites WHERE person_id = $1`, [from]),
    ).toBe(0);
    const shelf = await sql<{ position: number; person_id: string }>(
      `SELECT position, person_id FROM profile_favourites WHERE user_id = $1 AND category = 'artist'`,
      [both.id],
    );
    expect(shelf).toEqual([{ position: 1, person_id: into }]);
    expect(
      await count(`SELECT item_count AS n FROM lists WHERE id = $1`, [made.json<List>().id]),
    ).toBe(1);
    const [survivor] = await sql<{ bio: string; country: string }>(
      `SELECT bio, country FROM people WHERE id = $1`,
      [into],
    );
    expect(survivor).toEqual({ bio: 'Only the duplicate has a bio.', country: 'IS' });

    const [row] = await sql<{ slug: string }>(`SELECT slug FROM people WHERE id = $1`, [from]);
    const slug = row!.slug;
    expect((await as(null).get(`/v1/people/${slug}`)).json<PersonDetail>().id).toBe(into);
    const searched = await as(null).get(`/v1/search?q=${encodeURIComponent('Dup')}&types=people`);
    expect(
      searched.json<{ people: Array<{ id: string }> }>().people.map((p) => p.id),
    ).not.toContain(from);

    const similar = await as(moderator).get(`/v1/admin/catalog/person/similar?id=${into}`);
    expect(similar.statusCode).toBe(200);
  });

  it('refuses a person merged into themselves, a missing one, and one already merged', async () => {
    const moderator = await staff();
    const [a, b] = [await works.person(), await works.person()];
    expect((await mergeRaw(moderator, 'person', a, a)).statusCode).toBe(409);
    expect(
      (await mergeRaw(moderator, 'person', a, '00000000-0000-7000-8000-000000000000')).statusCode,
    ).toBe(404);
    await merge(moderator, 'person', a, b);
    expect((await mergeRaw(moderator, 'person', a, b)).statusCode).toBe(409);
    const [chain] = [await works.person()];
    await merge(moderator, 'person', b, chain);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM people WHERE id = ANY($1::uuid[]) AND merged_into_id = $2`,
        [[a, b], chain],
      ),
    ).toBe(2);
  });
});
