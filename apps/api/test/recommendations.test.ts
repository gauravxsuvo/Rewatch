import {
  RECOMMENDATION_MIN_TITLES,
  RECOMMENDATION_REASONS,
  type RecommendationReason,
  type Recommendations,
} from '@rewatch/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { tasteHelpers } from './support/taste';

const ctx = useTestApp();
const t = tasteHelpers(ctx);
const { as, sql, works } = t;

// The catalog is shared by every test in the file, and what one test made would crowd the next
// one's picks: each test starts with the works of the others unlisted (hidden as adult).
beforeEach(async () => {
  await sql(`UPDATE media SET is_adult = true`);
});

type Pick = Recommendations['items'][number];

const picksRaw = (viewer: SignedUpUser | null, query = '?limit=48') =>
  as(viewer).get(`/v1/me/recommendations${query}`);
const picksOf = async (viewer: SignedUpUser, query = '?limit=48') => {
  const res = await picksRaw(viewer, query);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Recommendations>();
};
const isPersonal = (item: Pick) => !item.sources.includes('popular');
const personal = (result: Recommendations) => result.items.filter(isPersonal);
const ids = (items: Pick[]) => items.map((item) => item.media.id);
const reason = <T extends RecommendationReason['type']>(item: Pick, type: T) =>
  item.reasons.find((r) => r.type === type) as
    Extract<RecommendationReason, { type: T }> | undefined;

const feedback = (user: SignedUpUser, mediaId: string, body: unknown) =>
  as(user).put(`/v1/me/recommendations/${mediaId}/feedback`, body);

const follow = async (follower: SignedUpUser, followee: SignedUpUser) => {
  const res = await as(follower).post(`/v1/users/${followee.username}/follow`);
  expect(res.statusCode, res.body).toBeLessThan(300);
};

/**
 * A person who watches science fiction by Denis Villeneuve (eight films, all rated 4½), and
 * has rated two comedies from the nineties at 2½. Nothing else is theirs.
 */
async function sciFiFan() {
  const viewer = await signup(ctx().app);
  const villeneuve = await works.person('Denis Villeneuve');
  const seen: string[] = [];
  for (let n = 0; n < 8; n += 1) {
    const id = await t.film({
      genres: ['science-fiction', 'drama'],
      director: villeneuve,
      year: 2015,
    });
    await t.rate(viewer, id, 90);
    seen.push(id);
  }
  for (let n = 0; n < 2; n += 1) {
    const id = await t.film({ genres: ['comedy'], year: 1995 });
    await t.rate(viewer, id, 50);
    seen.push(id);
  }
  return { viewer, villeneuve, seen };
}

/** Someone who rates what the fan rated, the same way, and then more. */
async function twinOf(fan: Awaited<ReturnType<typeof sciFiFan>>) {
  const twin = await signup(ctx().app);
  for (const id of fan.seen.slice(0, 8)) await t.rate(twin, id, 90);
  for (const id of fan.seen.slice(8)) await t.rate(twin, id, 50);
  return twin;
}

describe('a new account', () => {
  it('is told what is well rated, and that picking needs a few titles', async () => {
    const user = await signup(ctx().app);
    const raters = await Promise.all([1, 2, 3].map(() => signup(ctx().app)));
    for (const [index, kind] of ['comedy', 'drama', 'western'].entries()) {
      const id = await t.film({ genres: [kind] });
      for (const rater of raters) await t.rate(rater, id, 60 + index * 20);
    }
    await ctx().app.services.discovery.refreshScores();
    const result = await picksOf(user, '?limit=12');
    expect(result).toMatchObject({
      ready: false,
      need: RECOMMENDATION_MIN_TITLES,
      titles: 0,
      kind: null,
      personal: 0,
    });
    expect(result.items).toHaveLength(3);
    expect(result.items.map((item) => item.ratingAverage)).toEqual([5, 4, 3]);
    for (const item of result.items) {
      expect(item.sources).toEqual(['popular']);
      expect(item.reasons).toEqual([
        { type: 'popular', average: item.ratingAverage, ratings: item.ratingCount },
      ]);
    }
  });

  it('needs an account', async () => {
    expect((await picksRaw(null)).statusCode).toBe(401);
    expect((await as(null).get('/v1/me/recommendations/hidden')).statusCode).toBe(401);
    expect(
      (
        await as(null).put('/v1/me/recommendations/00000000-0000-4000-8000-000000000000/feedback', {
          feedback: 'dismissed',
        })
      ).statusCode,
    ).toBe(401);
  });

  it('stays unready until the fifth title, then picks', async () => {
    const user = await signup(ctx().app);
    for (let n = 0; n < RECOMMENDATION_MIN_TITLES - 1; n += 1) {
      await t.rate(user, await t.film({ genres: ['comedy'] }), 80);
    }
    expect(await picksOf(user)).toMatchObject({ ready: false, titles: 4, personal: 0 });
    await t.rate(user, await t.film({ genres: ['comedy'] }), 80);
    const ready = await picksOf(user);
    expect(ready).toMatchObject({ ready: true, titles: 5 });
  });
});

describe('what is picked', () => {
  it('puts the work by their favourite director in their favourite genre first, with the reasons', async () => {
    const { viewer, villeneuve } = await sciFiFan();
    const best = await t.film({
      genres: ['science-fiction', 'drama'],
      director: villeneuve,
      year: 2016,
    });
    const other = await t.film({ genres: ['science-fiction', 'thriller'], year: 2014 });
    const romance = await t.film({ genres: ['romance'], year: 1998 });
    const western = await t.film({ genres: ['western'], year: 1962 });

    const result = await picksOf(viewer);
    expect(result.ready).toBe(true);
    const mine = personal(result);
    expect(ids(mine).slice(0, 2)).toEqual([best, other]);
    expect(ids(mine)).not.toContain(western);
    expect(ids(mine)).not.toContain(romance);
    expect(result.personal).toBe(mine.length);

    const top = mine[0]!;
    expect(top.sources).toContain('content');
    expect(top.category).toBe('film');
    const traits = top.reasons.flatMap((r) => (r.type === 'trait' ? [r.trait] : []));
    expect(traits.map((trait) => trait.type)).toEqual(
      expect.arrayContaining(['genre', 'director']),
    );
    const director = traits.find((trait) => trait.type === 'director')!;
    expect(director).toMatchObject({ label: 'Denis Villeneuve', works: 8, average: 4.5 });
    expect(director.slug).toBeTruthy();
    expect(['Science Fiction', 'Drama']).toContain(traits.find((x) => x.type === 'genre')!.label);
    // The second pick has the genre but not the director.
    const second = mine[1]!.reasons.flatMap((r) => (r.type === 'trait' ? [r.trait.type] : []));
    expect(second).toContain('genre');
    expect(second).not.toContain('director');
  });

  it('never offers what is already theirs: seen, rated, liked, queued, logged, in progress or hidden', async () => {
    const { viewer } = await sciFiFan();
    const make = () => t.film({ genres: ['science-fiction'], year: 2016 });
    const [watched, rated, liked, queued, logged, hiddenNow, free] = await Promise.all([
      make(),
      make(),
      make(),
      make(),
      make(),
      make(),
      make(),
    ]);
    const show = await works.series([2], { releaseYear: 2017 });
    await works.tag(show.series, 'science-fiction');
    await t.watch(viewer, watched);
    await t.rate(viewer, rated, 20);
    await t.like(viewer, liked);
    expect((await as(viewer).post('/v1/me/backlog', { mediaId: queued })).statusCode).toBeLessThan(
      300,
    );
    // A diary entry with no status of its own (the status was cleared; the entry is history).
    await sql(
      `INSERT INTO diary_entries (user_id, media_id, consumed_on) VALUES ($1, $2, current_date)`,
      [viewer.id, logged],
    );
    expect((await feedback(viewer, hiddenNow, { feedback: 'dismissed' })).statusCode).toBe(200);
    await t.track(viewer, show.series, { status: 'in_progress' });

    const shown = ids((await picksOf(viewer)).items);
    for (const id of [watched, rated, liked, queued, logged, hiddenNow, show.series]) {
      expect(shown).not.toContain(id);
    }
    expect(shown).toContain(free);
  });

  it('is about films, series, anime and albums only, and about listed works', async () => {
    const { viewer } = await sciFiFan();
    const show = await works.series([2], { releaseYear: 2017 });
    await works.tag(show.series, 'science-fiction', 'drama');
    const adult = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const merged = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const survivor = await t.film({ genres: ['science-fiction'], year: 2016 });
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    await sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [merged, survivor]);
    const shown = ids((await picksOf(viewer)).items);
    expect(shown).toContain(show.series);
    expect(shown).toContain(survivor);
    expect(shown).not.toContain(adult);
    expect(shown).not.toContain(merged);
    for (const id of [...show.seasons, ...show.episodes.flat()]) expect(shown).not.toContain(id);
  });

  it("narrows to a kind and finds the person's anime, series and albums", async () => {
    const { viewer } = await sciFiFan();
    const show = await works.series([2], { releaseYear: 2017 });
    await works.tag(show.series, 'science-fiction', 'drama');
    const anime = await t.film({ genres: ['science-fiction'], formats: ['anime'], year: 2016 });
    const film = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const { album } = await works.album(2);
    await works.tag(album, 'jazz');

    const kindOf = async (kind: string) =>
      ids((await picksOf(viewer, `?kind=${kind}&limit=48`)).items);
    const series = await kindOf('series');
    expect(series).toContain(show.series);
    expect(series).not.toContain(film);
    const films = await kindOf('film');
    expect(films).toContain(film);
    expect(films).not.toContain(anime);
    expect(films).not.toContain(show.series);
    expect(await kindOf('anime')).toContain(anime);
    const albums = await picksOf(viewer, '?kind=album&limit=48');
    expect(albums.kind).toBe('album');
    expect(albums.items.every((item) => item.category === 'album')).toBe(true);
    expect(ids(personal(albums))).not.toContain(film);
    for (const bad of ['kind=book', 'limit=0', 'limit=49', 'limit=x']) {
      expect((await picksRaw(viewer, `?${bad}`)).statusCode, bad).toBe(400);
    }
  });

  it('fills the page with what is well rated when there are not enough picks, and says how many were picked', async () => {
    const { viewer } = await sciFiFan();
    await t.film({ genres: ['science-fiction'], year: 2016 });
    for (let n = 0; n < 4; n += 1) await t.film({ genres: ['western'], year: 1960 + n });
    const result = await picksOf(viewer, '?limit=30');
    expect(result.items.length).toBeGreaterThan(result.personal);
    const rest = result.items.slice(result.personal);
    expect(rest.every((item) => item.sources.includes('popular'))).toBe(true);
    expect(result.items.slice(0, result.personal).every(isPersonal)).toBe(true);
    expect(new Set(ids(result.items)).size).toBe(result.items.length);
  });

  it('gives every pick one to three reasons and never the same work twice', async () => {
    const { viewer, villeneuve } = await sciFiFan();
    for (let n = 0; n < 6; n += 1) {
      await t.film({ genres: ['science-fiction'], director: villeneuve, year: 2016 });
    }
    const result = await picksOf(viewer);
    expect(new Set(ids(result.items)).size).toBe(result.items.length);
    for (const item of result.items) {
      expect(item.reasons.length).toBeGreaterThanOrEqual(1);
      expect(item.reasons.length).toBeLessThanOrEqual(RECOMMENDATION_REASONS);
    }
  });

  it("lets one person's films not fill the page while others wait", async () => {
    const { viewer, villeneuve } = await sciFiFan();
    for (let n = 0; n < 8; n += 1) {
      await t.film({ genres: ['science-fiction', 'drama'], director: villeneuve, year: 2016 });
    }
    const outsiders: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      outsiders.push(await t.film({ genres: ['science-fiction', 'drama'], year: 2016 }));
    }
    const mine = personal(await picksOf(viewer));
    const firstFive = ids(mine).slice(0, 5);
    expect(firstFive.some((id) => outsiders.includes(id))).toBe(true);
  });

  it('puts the better rated of two equal fits first', async () => {
    const { viewer } = await sciFiFan();
    const poor = await t.film({ genres: ['science-fiction'], year: 2016 });
    const good = await t.film({ genres: ['science-fiction'], year: 2016 });
    const raters = await Promise.all([1, 2, 3].map(() => signup(ctx().app)));
    for (const user of raters) {
      await t.rate(user, good, 100);
      await t.rate(user, poor, 20);
    }
    await ctx().app.services.discovery.refreshScores();
    const mine = ids(personal(await picksOf(viewer)));
    expect(mine.indexOf(good)).toBeGreaterThanOrEqual(0);
    expect(mine.indexOf(good)).toBeLessThan(mine.indexOf(poor));
  });
});

describe('when they act', () => {
  it('takes a pick away the moment they rate it, and the profile follows', async () => {
    const { viewer } = await sciFiFan();
    const first = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const second = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    expect(ids(personal(await picksOf(viewer)))).toEqual(expect.arrayContaining([first, second]));

    await t.rate(viewer, first, 100);
    const after = ids((await picksOf(viewer)).items);
    expect(after).not.toContain(first);
    expect(after).toContain(second);
  });

  it('keeps a hidden work hidden for good, through every recomputation, until it is brought back', async () => {
    const { viewer } = await sciFiFan();
    const keep = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const gone = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    expect(ids((await picksOf(viewer)).items)).toContain(gone);

    expect((await feedback(viewer, gone, { feedback: 'not_interested' })).json()).toEqual({
      mediaId: gone,
      feedback: 'not_interested',
    });
    expect(ids((await picksOf(viewer)).items)).not.toContain(gone);
    // Rate something else (the profile changes, the picks are worked out afresh), force it too.
    await t.rate(viewer, await t.film({ genres: ['science-fiction'], year: 2017 }), 90);
    await sql(`UPDATE user_taste SET recs_computed_at = NULL WHERE user_id = $1`, [viewer.id]);
    const again = ids((await picksOf(viewer)).items);
    expect(again).not.toContain(gone);
    expect(again).toContain(keep);

    expect((await as(viewer).del(`/v1/me/recommendations/${gone}/feedback`)).statusCode).toBe(204);
    expect((await as(viewer).del(`/v1/me/recommendations/${gone}/feedback`)).statusCode).toBe(204);
    expect(ids((await picksOf(viewer)).items)).toContain(gone);
  });

  it('keeps hiding after the stored picks are gone and rebuilt', async () => {
    const { viewer } = await sciFiFan();
    const gone = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    await picksOf(viewer);
    await feedback(viewer, gone, { feedback: 'already_seen' });
    await sql(`DELETE FROM recommendations WHERE user_id = $1`, [viewer.id]);
    await sql(`UPDATE user_taste SET recs_computed_at = NULL WHERE user_id = $1`, [viewer.id]);
    expect(ids((await picksOf(viewer)).items)).not.toContain(gone);
    // Even the filler never brings it back.
    expect(ids((await picksOf(viewer, '?limit=48&kind=film')).items)).not.toContain(gone);
  });

  it('is private to the person who hid', async () => {
    const { viewer } = await sciFiFan();
    const other = await sciFiFan();
    const shared = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    await feedback(viewer, shared, { feedback: 'dismissed' });
    expect(ids((await picksOf(other.viewer)).items)).toContain(shared);
  });
});

describe('feedback', () => {
  it('validates the answer and the work, changes a mind and lists what was hidden', async () => {
    const user = await signup(ctx().app);
    const a = await t.film({ genres: ['comedy'] });
    const b = await t.film({ genres: ['comedy'] });
    expect((await feedback(user, a, { feedback: 'meh' })).statusCode).toBe(400);
    expect((await feedback(user, a, {})).statusCode).toBe(400);
    expect((await feedback(user, 'not-a-uuid', { feedback: 'dismissed' })).statusCode).toBe(400);
    expect(
      (await feedback(user, '00000000-0000-4000-8000-000000000000', { feedback: 'dismissed' }))
        .statusCode,
    ).toBe(404);
    const show = await works.series([1]);
    expect(
      (await feedback(user, show.episodes[0]![0]!, { feedback: 'dismissed' })).statusCode,
    ).toBe(404);
    expect((await feedback(user, show.seasons[0]!, { feedback: 'dismissed' })).statusCode).toBe(
      404,
    );

    expect((await feedback(user, a, { feedback: 'dismissed' })).statusCode).toBe(200);
    expect((await feedback(user, a, { feedback: 'dismissed' })).statusCode).toBe(200);
    expect((await feedback(user, b, { feedback: 'already_seen' })).statusCode).toBe(200);
    expect((await feedback(user, a, { feedback: 'not_interested' })).statusCode).toBe(200);
    const rows = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM recommendation_feedback WHERE user_id = $1`,
      [user.id],
    );
    expect(rows[0]!.n).toBe(2);

    const res = await as(user).get('/v1/me/recommendations/hidden');
    expect(res.statusCode).toBe(200);
    const hidden = res.json<{
      total: number;
      items: Array<{ media: { id: string }; feedback: string; at: string }>;
    }>();
    expect(hidden.total).toBe(2);
    expect(hidden.items.map((item) => [item.media.id, item.feedback])).toEqual([
      [a, 'not_interested'],
      [b, 'already_seen'],
    ]);
    expect(new Date(hidden.items[0]!.at).getTime()).toBeGreaterThanOrEqual(
      new Date(hidden.items[1]!.at).getTime(),
    );
    expect(
      (await as(user).get('/v1/me/recommendations/hidden?limit=1')).json<{ items: unknown[] }>()
        .items,
    ).toHaveLength(1);
    expect((await as(user).get('/v1/me/recommendations/hidden?limit=101')).statusCode).toBe(400);
  });

  it('leaves out of the hidden list what the catalog no longer lists', async () => {
    const user = await signup(ctx().app);
    const a = await t.film({ genres: ['comedy'] });
    const b = await t.film({ genres: ['comedy'] });
    await feedback(user, a, { feedback: 'dismissed' });
    await feedback(user, b, { feedback: 'dismissed' });
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [a]);
    const hidden = (await as(user).get('/v1/me/recommendations/hidden')).json<{
      total: number;
      items: Array<{ media: { id: string } }>;
    }>();
    expect(hidden.total).toBe(1);
    expect(hidden.items.map((item) => item.media.id)).toEqual([b]);
  });

  it('is still allowed to a suspended account: it is a private preference, nothing is posted', async () => {
    const { viewer } = await sciFiFan();
    const film = await t.film({ genres: ['science-fiction'] });
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [viewer.id],
    );
    expect((await feedback(viewer, film, { feedback: 'dismissed' })).statusCode).toBe(200);
  });
});

describe('related works', () => {
  it('names the loved work a sequel comes from, and the one a prequel leads to', async () => {
    const { viewer, seen } = await sciFiFan();
    const loved = seen[0]!;
    const sequel = await t.film({ genres: ['western'], year: 2020 });
    const earlier = await t.film({ genres: ['western'], year: 1990 });
    await sql(
      `INSERT INTO media_relations (from_media_id, to_media_id, type, source) VALUES ($1, $2, 'sequel_of', 'test'), ($2, $3, 'sequel_of', 'test')`,
      [sequel, loved, earlier],
    );
    await t.rate(viewer, loved, 100);

    const result = await picksOf(viewer);
    const sequelPick = result.items.find((item) => item.media.id === sequel);
    expect(sequelPick, 'a sequel to a five-star film is a pick whatever its genre').toBeDefined();
    expect(sequelPick!.sources).toContain('related');
    const link = reason(sequelPick!, 'related')!;
    expect(link).toMatchObject({ relation: 'sequel_of', role: 'pick_is', rating: 100 });
    expect(link.media.id).toBe(loved);

    const earlierPick = result.items.find((item) => item.media.id === earlier);
    expect(earlierPick).toBeDefined();
    expect(reason(earlierPick!, 'related')).toMatchObject({
      relation: 'sequel_of',
      role: 'loved_is',
    });
  });

  it('needs the other work to have been loved', async () => {
    const { viewer } = await sciFiFan();
    const meh = await t.film({ genres: ['drama'], year: 2001 });
    const sequel = await t.film({ genres: ['western'], year: 2002 });
    await t.rate(viewer, meh, 50);
    await sql(
      `INSERT INTO media_relations (from_media_id, to_media_id, type, source) VALUES ($1, $2, 'sequel_of', 'test')`,
      [sequel, meh],
    );
    expect(ids((await picksOf(viewer)).items.filter(isPersonal))).not.toContain(sequel);
  });
});

describe('people like you', () => {
  it('lifts what people with the same taste loved, and says how many', async () => {
    const fan = await sciFiFan();
    const twins = await Promise.all([1, 2, 3].map(() => twinOf(fan)));
    await t.settle();
    const loved = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const unknown = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    for (const twin of twins) await t.rate(twin, loved, 100);

    const mine = personal(await picksOf(fan.viewer));
    const order = ids(mine);
    expect(order.indexOf(loved)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(loved)).toBeLessThan(order.indexOf(unknown));
    const pick = mine.find((item) => item.media.id === loved)!;
    expect(pick.sources).toContain('neighbours');
    expect(reason(pick, 'neighbours')).toEqual({ type: 'neighbours', count: 3 });
    expect(JSON.stringify(pick)).not.toContain(twins[0]!.username);
  });

  it('is lowered by what they disliked', async () => {
    const fan = await sciFiFan();
    const twins = await Promise.all([1, 2, 3].map(() => twinOf(fan)));
    await t.settle();
    const disliked = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const neutral = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    for (const twin of twins) await t.rate(twin, disliked, 10);
    const order = ids(personal(await picksOf(fan.viewer)));
    expect(order.indexOf(neutral)).toBeGreaterThanOrEqual(0);
    const at = order.indexOf(disliked);
    expect(at === -1 || at > order.indexOf(neutral)).toBe(true);
  });

  it('does not name, count or use someone who closed their ratings or blocked them', async () => {
    const fan = await sciFiFan();
    const twins = await Promise.all([1, 2, 3, 4].map(() => twinOf(fan)));
    await t.settle();
    const loved = await t.film({ genres: ['western'], year: 1962 });
    for (const twin of twins) await t.rate(twin, loved, 100);
    expect(ids(personal(await picksOf(fan.viewer)))).toContain(loved);

    // One closes their ratings, one blocks the viewer: the count follows at once.
    await t.hide(twins[0]!, { ratingsVisibility: 'private' });
    expect(
      (await as(twins[1]!).post(`/v1/users/${fan.viewer.username}/block`)).statusCode,
    ).toBeLessThan(300);
    const pick = personal(await picksOf(fan.viewer)).find((item) => item.media.id === loved);
    expect(pick).toBeDefined();
    expect(reason(pick!, 'neighbours')).toEqual({ type: 'neighbours', count: 2 });

    // Everyone closes up: a work that only they spoke for is no longer a pick.
    await t.hide(twins[2]!, { diaryVisibility: 'private' });
    await t.hide(twins[3]!, { ratingsVisibility: 'private' });
    expect(ids((await picksOf(fan.viewer)).items)).not.toContain(loved);
    // ... and it does not come back as filler either: nothing says it is well rated.
    expect(ids(personal(await picksOf(fan.viewer)))).not.toContain(loved);
  });

  it('does not use people who are muted', async () => {
    const fan = await sciFiFan();
    const twins = await Promise.all([1, 2, 3, 4].map(() => twinOf(fan)));
    await t.settle();
    const loved = await t.film({ genres: ['western'], year: 1962 });
    for (const twin of twins) await t.rate(twin, loved, 100);
    expect(ids(personal(await picksOf(fan.viewer)))).toContain(loved);
    for (const twin of twins) {
      expect(
        (await as(fan.viewer).post(`/v1/users/${twin.username}/mute`)).statusCode,
      ).toBeLessThan(300);
    }
    expect(ids((await picksOf(fan.viewer)).items)).not.toContain(loved);
  });
});

describe('people they follow', () => {
  it('lifts what several of them loved, and names them as the viewer may see them', async () => {
    const { viewer } = await sciFiFan();
    const friends = await Promise.all([1, 2, 3].map(() => signup(ctx().app)));
    for (const friend of friends) await follow(viewer, friend);
    const loved = await t.film({ genres: ['western'], year: 1962 });
    const quiet = await t.film({ genres: ['western'], year: 1963 });
    for (const friend of friends) await t.rate(friend, loved, 100);
    await t.rate(friends[0]!, quiet, 100);

    const mine = personal(await picksOf(viewer));
    const pick = mine.find((item) => item.media.id === loved)!;
    expect(pick, 'three followed people loved it').toBeDefined();
    expect(pick.sources).toContain('following');
    const following = reason(pick, 'following')!;
    expect(following.count).toBe(3);
    expect(following.sample.map((user) => user.username).sort()).toEqual(
      friends.map((friend) => friend.username).sort(),
    );
    // One person's word is not enough to pick a work outside their taste.
    expect(ids(mine)).not.toContain(quiet);
  });

  it('stops naming a person who closed their ratings, and drops a pick that only they spoke for', async () => {
    const { viewer } = await sciFiFan();
    const friends = await Promise.all([1, 2, 3].map(() => signup(ctx().app)));
    for (const friend of friends) await follow(viewer, friend);
    const loved = await t.film({ genres: ['western'], year: 1962 });
    const scifi = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    for (const friend of friends) {
      await t.rate(friend, loved, 100);
      await t.rate(friend, scifi, 100);
    }
    expect(ids(personal(await picksOf(viewer)))).toEqual(expect.arrayContaining([loved, scifi]));

    await t.hide(friends[0]!, { ratingsVisibility: 'private' });
    const result = await picksOf(viewer);
    const scifiPick = result.items.find((item) => item.media.id === scifi)!;
    const named = reason(scifiPick, 'following')!;
    expect(named.count).toBe(2);
    expect(named.sample.map((user) => user.username)).not.toContain(friends[0]!.username);

    for (const friend of friends.slice(1)) await t.hide(friend, { ratingsVisibility: 'private' });
    const later = await picksOf(viewer);
    expect(ids(later.items)).not.toContain(loved);
    // What taste alone speaks for stays, now without anyone named.
    const stays = later.items.find((item) => item.media.id === scifi)!;
    expect(stays).toBeDefined();
    expect(reason(stays, 'following')).toBeUndefined();
  });

  it('does not use accounts that were only asked, blocked or muted', async () => {
    const { viewer } = await sciFiFan();
    const [pending, blocked, muted] = await Promise.all([1, 2, 3].map(() => signup(ctx().app)));
    await t.hide(pending!, { requireFollowApproval: true });
    await follow(viewer, pending!);
    await follow(viewer, blocked!);
    await follow(viewer, muted!);
    expect((await as(viewer).post(`/v1/users/${blocked!.username}/block`)).statusCode).toBeLessThan(
      300,
    );
    expect((await as(viewer).post(`/v1/users/${muted!.username}/mute`)).statusCode).toBeLessThan(
      300,
    );
    const loved = await t.film({ genres: ['western'], year: 1962 });
    for (const friend of [pending!, blocked!, muted!]) await t.rate(friend, loved, 100);
    const result = await picksOf(viewer);
    expect(ids(personal(result))).not.toContain(loved);
    expect(result.items.every((item) => !item.reasons.some((r) => r.type === 'following'))).toBe(
      true,
    );
  });
});

describe('freshness', () => {
  it('works the picks out once and keeps them, until the profile changes or a few hours pass', async () => {
    const { viewer } = await sciFiFan();
    await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const stamp = async () =>
      (
        await sql<{ at: string }>(
          `SELECT min(computed_at)::text AS at FROM recommendations WHERE user_id = $1`,
          [viewer.id],
        )
      )[0]!.at;
    const count = async () =>
      (
        await sql<{ n: number }>(
          `SELECT count(*)::int AS n FROM recommendations WHERE user_id = $1`,
          [viewer.id],
        )
      )[0]!.n;

    await picksOf(viewer);
    const first = await stamp();
    expect(await count()).toBeGreaterThan(0);
    await picksOf(viewer);
    expect(await stamp()).toBe(first);

    // A rating changes the profile: the next read works the picks out again.
    await t.rate(viewer, await t.film({ genres: ['science-fiction'], year: 2017 }), 90);
    await picksOf(viewer);
    expect(await stamp()).not.toBe(first);

    // Old picks are worked out again too.
    const second = await stamp();
    await sql(
      `UPDATE user_taste SET recs_computed_at = now() - interval '7 hours' WHERE user_id = $1`,
      [viewer.id],
    );
    await picksOf(viewer);
    expect(await stamp()).not.toBe(second);
  });

  it('shows a new work as soon as the next recomputation, not before', async () => {
    const { viewer } = await sciFiFan();
    await picksOf(viewer);
    const late = await t.film({ genres: ['science-fiction', 'drama'], year: 2018 });
    expect(ids(personal(await picksOf(viewer)))).not.toContain(late);
    await sql(`UPDATE user_taste SET recs_computed_at = NULL WHERE user_id = $1`, [viewer.id]);
    expect(ids(personal(await picksOf(viewer)))).toContain(late);
  });

  it('serves a burst of readers from one computation', async () => {
    const { viewer } = await sciFiFan();
    await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    const results = await Promise.all(Array.from({ length: 6 }, () => picksRaw(viewer)));
    expect(results.every((res) => res.statusCode === 200)).toBe(true);
    const rows = await sql<{ n: number }>(
      `SELECT count(DISTINCT computed_at)::int AS n FROM recommendations WHERE user_id = $1`,
      [viewer.id],
    );
    expect(rows[0]!.n).toBe(1);
    const lists = results.map((res) => res.json<Recommendations>().personal);
    expect(new Set(lists.filter((n) => n > 0)).size).toBeLessThanOrEqual(1);
  });

  it('is dropped by the nightly job when nobody has opened it for two weeks', async () => {
    const { viewer } = await sciFiFan();
    await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    await picksOf(viewer);
    await sql(
      `UPDATE recommendations SET computed_at = now() - interval '15 days' WHERE user_id = $1`,
      [viewer.id],
    );
    const { deleted } = await ctx().app.services.recommendations.maintain();
    expect(deleted).toBeGreaterThan(0);
    expect(
      (
        await sql<{ n: number }>(
          `SELECT count(*)::int AS n FROM recommendations WHERE user_id = $1`,
          [viewer.id],
        )
      )[0]!.n,
    ).toBe(0);
    // And the next read simply works them out again.
    await sql(`UPDATE user_taste SET recs_computed_at = NULL WHERE user_id = $1`, [viewer.id]);
    expect((await picksOf(viewer)).personal).toBeGreaterThan(0);
  });
});

describe("whose data a person's picks use", () => {
  it('works for someone whose own diary and ratings are private: they are their own', async () => {
    const fan = await sciFiFan();
    await t.hide(fan.viewer, { diaryVisibility: 'private', ratingsVisibility: 'private' });
    const film = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    expect(ids(personal(await picksOf(fan.viewer)))).toContain(film);
  });

  it("is never what someone else sees: nothing about a person's picks is readable by another", async () => {
    const fan = await sciFiFan();
    const stranger = await signup(ctx().app);
    const film = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    await feedback(fan.viewer, film, { feedback: 'dismissed' });
    const theirs = await picksOf(stranger);
    expect(theirs.personal).toBe(0);
    expect(JSON.stringify(theirs)).not.toContain(fan.viewer.username);
  });

  it('is gone with the account, picks and feedback alike', async () => {
    const fan = await sciFiFan();
    const film = await t.film({ genres: ['science-fiction', 'drama'], year: 2016 });
    await picksOf(fan.viewer);
    await feedback(fan.viewer, film, { feedback: 'dismissed' });
    await sql(`DELETE FROM users WHERE id = $1`, [fan.viewer.id]);
    for (const table of ['recommendations', 'recommendation_feedback']) {
      expect(
        (
          await sql<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`, [
            fan.viewer.id,
          ])
        )[0]!.n,
      ).toBe(0);
    }
  });
});

describe('the schema', () => {
  it('refuses a pick with no source, an unknown source or category, a score of zero and reasons that are not a list', async () => {
    const fan = await sciFiFan();
    const film = await t.film({ genres: ['science-fiction'] });
    const insert = (over: Record<string, unknown> = {}) => {
      const row = { category: 'film', score: 0.5, sources: '{content}', reasons: '[]', ...over };
      return sql(
        `INSERT INTO recommendations (user_id, media_id, category, score, sources, reasons)
         VALUES ($1, $2, $3, $4, $5::text[], $6::jsonb)`,
        [fan.viewer.id, film, row.category, row.score, row.sources, row.reasons],
      );
    };
    await expect(insert({ sources: '{}' })).rejects.toThrow(/recommendations_sources_check/);
    await expect(insert({ sources: '{magic}' })).rejects.toThrow(/recommendations_sources_check/);
    await expect(insert({ category: 'book' })).rejects.toThrow(/recommendations_category_check/);
    await expect(insert({ score: 0 })).rejects.toThrow(/recommendations_score_check/);
    await expect(insert({ reasons: '{}' })).rejects.toThrow(/recommendations_reasons_check/);
    await insert();
    await expect(insert()).rejects.toThrow(/recommendations_user_id_media_id_pk/);
  });

  it('refuses feedback that is not one of the three', async () => {
    const fan = await sciFiFan();
    const film = await t.film({ genres: ['science-fiction'] });
    await expect(
      sql(
        `INSERT INTO recommendation_feedback (user_id, media_id, feedback) VALUES ($1, $2, 'later')`,
        [fan.viewer.id, film],
      ),
    ).rejects.toThrow(/recommendation_feedback_check/);
  });
});
