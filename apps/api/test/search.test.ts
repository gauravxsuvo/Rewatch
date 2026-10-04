import type {
  List,
  MediaSummary,
  MemberHit,
  Page,
  PersonSummary,
  ReviewHit,
  SearchResult,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { signup, type SignedUpUser } from './support/auth';
import { useTestApp } from './support/app';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

let counter = 0;
/** A made-up word (letters and digits), so a test only ever finds its own rows. */
const word = (prefix = 'zq') => `${prefix}${++counter}x${process.pid % 1000}`;

const find = async (user: SignedUpUser | null, q: string, query = '') => {
  const res = await as(user).get(`/v1/search?q=${encodeURIComponent(q)}${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<SearchResult>();
};
const titles = (items: Array<{ title: string }>) => items.map((item) => item.title);

const film = (title: string, releaseYear = 2000) => works.film({ title, releaseYear });
const setPopularity = (id: string, score: number) =>
  sql(`UPDATE media_stats SET popularity_score = $2 WHERE media_id = $1`, [id, score]);

const member = (username: string, displayName?: string) =>
  signup(ctx().app, { username }).then(async (user) => {
    if (displayName) {
      await sql(
        `INSERT INTO user_profiles (user_id, display_name) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name`,
        [user.id, displayName],
      );
    }
    return user;
  });

const settings = (user: SignedUpUser, column: string, value: string | boolean) =>
  sql(
    `INSERT INTO user_settings (user_id, ${column}) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET ${column} = EXCLUDED.${column}`,
    [user.id, value],
  );

describe('search — works', () => {
  it('matches word prefixes, ignoring case and accents', async () => {
    const w = word();
    const id = await film(`Amélie ${w} Poulain`);
    const result = await find(null, `AMELIE ${w.slice(0, 5)}`);
    expect(result.works.map((work) => work.id)).toEqual([id]);
    expect((await find(null, `poulain ${w}`)).works.map((work) => work.id)).toEqual([id]);
  });

  it('tolerates typos and a missing letter', async () => {
    const w = word('quill');
    const id = await film(`${w} odyssey`);
    expect((await find(null, `${w} odysey`)).works.map((work) => work.id)).toContain(id);
    expect((await find(null, `${w.slice(0, -1)} odyssey`)).works.map((work) => work.id)).toContain(
      id,
    );
  });

  it('puts an exact title above a title that starts with it above a looser match', async () => {
    const w = word('rank');
    const loose = await film(`The ${w} Chronicles of Something`);
    const prefix = await film(`${w} Rising`);
    const exact = await film(w);
    const result = await find(null, w);
    expect(result.works.map((work) => work.id)).toEqual([exact, prefix, loose]);
  });

  it('lets popularity break ties between equally good matches, never beat a better one', async () => {
    const w = word('pop');
    const quiet = await film(`${w} Alpha`);
    const popular = await film(`${w} Beta`);
    await setPopularity(popular, 5_000);
    expect((await find(null, w)).works.map((work) => work.id)).toEqual([popular, quiet]);

    // An exact title still wins over a popular partial match.
    const exact = await film(w);
    expect((await find(null, w)).works[0]!.id).toBe(exact);
  });

  it('reads a trailing year as a preference for that year', async () => {
    const w = word('year');
    const early = await film(w, 1995);
    const late = await film(w, 2021);
    await setPopularity(early, 2_000);
    expect((await find(null, w)).works[0]!.id).toBe(early);
    expect((await find(null, `${w} 2021`)).works[0]!.id).toBe(late);
    expect((await find(null, `${w} (2021)`)).works[0]!.id).toBe(late);
    // The other year is still found, just not first.
    expect((await find(null, `${w} 2021`)).works.map((work) => work.id)).toContain(early);
  });

  it('keeps an implausible year as part of the title', async () => {
    const w = word('runner');
    const sequel = await film(`${w} 2049`, 2017);
    const original = await film(w, 1982);
    expect((await find(null, `${w} 2049`)).works[0]!.id).toBe(sequel);
    expect((await find(null, w)).works.map((work) => work.id)).toContain(original);
  });

  it('finds a title that is only a number', async () => {
    const id = await film(`2001 ${word('odyssey')}`);
    const result = await find(null, '2001');
    expect(result.works.map((work) => work.id)).toContain(id);
  });

  it('leaves out adult works, merged works, seasons and episodes', async () => {
    const w = word('hide');
    const shown = await film(`${w} shown`);
    const adult = await film(`${w} adult`);
    const merged = await film(`${w} merged`);
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    await sql(`UPDATE media SET merged_into_id = $2 WHERE id = $1`, [merged, shown]);
    const series = await works.series([2, 2]);
    await sql(`UPDATE media SET title = $2 WHERE id = $1`, [series.seasons[0], `${w} season`]);
    await sql(`UPDATE media SET title = $2 WHERE id = $1`, [
      series.episodes[0]![0],
      `${w} episode`,
    ]);
    expect((await find(null, w)).works.map((work) => work.id)).toEqual([shown]);
  });

  it('ranks tracks below albums and honours the kind filter', async () => {
    const w = word('trk');
    const { album, tracks } = await works.album(2);
    await sql(`UPDATE media SET title = $2 WHERE id = $1`, [album, `${w} album`]);
    await sql(`UPDATE media SET title = $2 WHERE id = $1`, [tracks[0], `${w} track`]);
    const f = await film(`${w} film`);
    const all = (await find(null, w)).works;
    expect(all.map((work) => work.id).slice(-1)).toEqual([tracks[0]]);
    expect(new Set(all.map((work) => work.id))).toEqual(new Set([album, tracks[0], f]));
    expect((await find(null, w, '&kind=album')).works.map((work) => work.id)).toEqual([album]);
    expect((await find(null, w, '&kind=track')).works.map((work) => work.id)).toEqual([tracks[0]]);
  });

  it('is safe against query syntax and refuses queries that are too short', async () => {
    for (const q of ['&|!():*<>', "'; DROP TABLE media; --", '\\\\', '%_%', '"quoted"']) {
      const res = await as(null).get(`/v1/search?q=${encodeURIComponent(q)}`);
      expect(res.statusCode, `${q}: ${res.body}`).toBe(200);
    }
    expect((await find(null, '&&&')).works).toEqual([]);
    for (const q of ['', ' ', 'a', ' a ']) {
      const res = await as(null).get(`/v1/search?q=${encodeURIComponent(q)}`);
      expect(res.statusCode, q).toBe(400);
    }
    expect((await as(null).get(`/v1/search?q=${'x'.repeat(101)}`)).statusCode).toBe(400);
    expect((await as(null).get('/v1/search')).statusCode).toBe(400);
  });

  it('pages through a window of results without repeats, and refuses a tampered cursor', async () => {
    const w = word('page');
    const ids = new Set<string>();
    for (let index = 0; index < 25; index++) ids.add(await film(`${w} ${index}`));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await as(null).get(
        `/v1/search/works?q=${w}&limit=10${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(res.statusCode, res.body).toBe(200);
      const page: Page<MediaSummary> = res.json();
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(25);
    expect(new Set(seen)).toEqual(ids);

    for (const bad of [
      'nonsense',
      Buffer.from('{"o":-1}').toString('base64url'),
      Buffer.from('{"o":100}').toString('base64url'),
      Buffer.from('{"o":"1"}').toString('base64url'),
      Buffer.from('{"x":1}').toString('base64url'),
    ]) {
      const res = await as(null).get(`/v1/search/works?q=${w}&cursor=${bad}`);
      expect(res.statusCode, bad).toBe(400);
    }
  });

  it('ranks every page of a typo search the same way, so nothing repeats or goes missing', async () => {
    const w = word('typo');
    const created = new Set<string>();
    for (let index = 0; index < 25; index++) created.add(await film(`${w} ${index}`));
    // One letter wrong: no title starts a word with it, so only similarity can find them.
    const wrong = `${w.slice(0, -2)}${w.at(-1)}${w.at(-2)}`;
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await as(null).get(
        `/v1/search/works?q=${wrong}&limit=10${cursor ? `&cursor=${cursor}` : ''}`,
      );
      const page: Page<MediaSummary> = res.json();
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.filter((id) => created.has(id)).length).toBeGreaterThanOrEqual(20);
  });

  it('never reaches past the first hundred results', async () => {
    const w = word('deep');
    await sql(
      `INSERT INTO media (kind, slug, title, release_year)
       SELECT 'film', $1::text || g, $1::text || ' ' || g, 2000 FROM generate_series(1, 130) g`,
      [w],
    );
    let cursor: string | null = null;
    let total = 0;
    do {
      const res = await as(null).get(
        `/v1/search/works?q=${w}&limit=50${cursor ? `&cursor=${cursor}` : ''}`,
      );
      const page: Page<MediaSummary> = res.json();
      total += page.items.length;
      cursor = page.nextCursor;
    } while (cursor);
    expect(total).toBe(100);
  });

  it('returns only the groups asked for, and says which have more', async () => {
    const w = word('grp');
    for (let index = 0; index < 4; index++) await film(`${w} ${index}`);
    const both = await find(null, w, '&types=works,people&limit=3');
    expect(both.works).toHaveLength(3);
    expect(both.more).toMatchObject({ works: true, people: false, members: false });
    expect(both.members).toEqual([]);
    const only = await find(null, w, '&types=people');
    expect(only.works).toEqual([]);
    expect((await as(null).get(`/v1/search?q=${w}&types=nope`)).statusCode).toBe(400);
    expect((await as(null).get(`/v1/search?q=${w}&limit=999`)).statusCode).toBe(400);
  });
});

describe('search — people', () => {
  it('finds people and bands by name, accents ignored, and not merged-away ones', async () => {
    const w = word('pers');
    const real = await works.person(`Zoë ${w}`);
    const gone = await works.person(`Zoe ${w} Duplicate`);
    await sql(`UPDATE people SET merged_into_id = $2 WHERE id = $1`, [gone, real]);
    const result = await find(null, `zoe ${w}`);
    expect(result.people.map((person: PersonSummary) => person.id)).toEqual([real]);
  });
});

describe('search — members', () => {
  it('finds by username prefix and by display name, best first', async () => {
    const w = word('mem');
    const exact = await member(w);
    const prefix = await member(`${w}fan`);
    const named = await member(word('other'), `Jürgen ${w}`);
    const result = await find(null, w);
    expect(result.members.map((m: MemberHit) => m.id)).toEqual([exact.id, prefix.id, named.id]);
    expect(result.members[2]!.displayName).toBe(`Jürgen ${w}`);
    // Accents are ignored in display names.
    expect((await find(null, `jurgen ${w}`)).members.map((m) => m.id)).toContain(named.id);
  });

  it('finds usernames with an underscore and tolerates a typo', async () => {
    const w = word('und');
    const id = (await member(`${w}_fan`)).id;
    expect((await find(null, `${w}_fa`)).members.map((m) => m.id)).toContain(id);
    expect((await find(null, `${w}_fn`)).members.map((m) => m.id)).toContain(id);
  });

  it('breaks ties by followers', async () => {
    const w = word('fol');
    const quiet = await member(`${w}a`);
    const loved = await member(`${w}b`);
    await sql(
      `INSERT INTO user_stats (user_id, followers_count) VALUES ($1, 500)
       ON CONFLICT (user_id) DO UPDATE SET followers_count = 500`,
      [loved.id],
    );
    expect((await find(null, w)).members.map((m) => m.id)).toEqual([loved.id, quiet.id]);
  });

  it('hides banned, deactivated, blocking and blocked people, and private profiles', async () => {
    const w = word('vis');
    const viewer = await signup(ctx().app);
    const open = await member(`${w}open`);
    const banned = await member(`${w}banned`);
    const gone = await member(`${w}gone`);
    const blocker = await member(`${w}blocker`);
    const blocked = await member(`${w}blocked`);
    const hidden = await member(`${w}hidden`);
    await sql(`UPDATE users SET status = 'banned' WHERE id = $1`, [banned.id]);
    await sql(`UPDATE users SET status = 'deactivated' WHERE id = $1`, [gone.id]);
    await sql(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2), ($3, $4)`, [
      blocker.id,
      viewer.id,
      viewer.id,
      blocked.id,
    ]);
    await settings(hidden, 'profile_visibility', 'private');

    const ids = (await find(viewer, w)).members.map((m) => m.id);
    expect(ids).toEqual([open.id]);
    // A stranger still finds the blockers and the blocked (blocks are between two people).
    const stranger = (await find(null, w)).members.map((m) => m.id);
    expect(new Set(stranger)).toEqual(new Set([open.id, blocker.id, blocked.id]));
    // The person with a private profile finds themselves.
    expect((await find(hidden, w)).members.map((m) => m.id)).toContain(hidden.id);
  });

  it('finds followers-only and approval-needed profiles, marked private', async () => {
    const w = word('priv');
    const followersOnly = await member(`${w}f`);
    const approval = await member(`${w}a`);
    await settings(followersOnly, 'profile_visibility', 'followers');
    await settings(approval, 'require_follow_approval', true);
    const result = await find(null, w);
    const byId = new Map(result.members.map((m) => [m.id, m]));
    expect(byId.get(followersOnly.id)?.isPrivate).toBe(false);
    expect(byId.get(approval.id)?.isPrivate).toBe(true);
  });

  it('never reveals more than the summary of a member', async () => {
    const w = word('safe');
    const person = await member(w, `Name ${w}`);
    await sql(`UPDATE user_profiles SET bio = 'secret bio' WHERE user_id = $1`, [person.id]);
    const raw = (await as(null).get(`/v1/search?q=${w}`)).body;
    expect(raw).not.toContain('secret bio');
    expect(raw).not.toContain(person.email);
    expect(raw).not.toContain('email');
  });
});

describe('search — lists', () => {
  const makeList = async (
    owner: SignedUpUser,
    title: string,
    options: { visibility?: string; description?: string; items?: number } = {},
  ) => {
    const res = await as(owner).post('/v1/lists', {
      title,
      visibility: options.visibility ?? 'public',
      ...(options.description ? { description: options.description } : {}),
    });
    expect(res.statusCode, res.body).toBe(201);
    const list = res.json<List>();
    for (let index = 0; index < (options.items ?? 1); index++) {
      const add = await as(owner).post(`/v1/lists/${list.id}/items`, {
        mediaId: await film(word('li')),
      });
      expect(add.statusCode, add.body).toBe(201);
    }
    return list;
  };

  it('finds public lists by title and by description, best first', async () => {
    const w = word('lst');
    const owner = await signup(ctx().app);
    const byDescription = await makeList(owner, 'Plain title', { description: `All about ${w}` });
    const byTitle = await makeList(owner, `${w} favourites`);
    const result = await find(null, w);
    expect(result.lists.map((l: List) => l.id)).toEqual([byTitle.id, byDescription.id]);
    expect(result.lists[0]!.preview.length).toBeGreaterThan(0);
  });

  it('leaves out unlisted, private, empty and moderated lists', async () => {
    const w = word('lvis');
    const owner = await signup(ctx().app);
    const shown = await makeList(owner, `${w} shown`);
    await makeList(owner, `${w} unlisted`, { visibility: 'unlisted' });
    await makeList(owner, `${w} private`, { visibility: 'private' });
    await makeList(owner, `${w} empty`, { items: 0 });
    const hidden = await makeList(owner, `${w} hidden`);
    const removed = await makeList(owner, `${w} removed`);
    await sql(`UPDATE lists SET moderation_state = 'hidden' WHERE id = $1`, [hidden.id]);
    await sql(`UPDATE lists SET moderation_state = 'removed' WHERE id = $1`, [removed.id]);
    expect((await find(null, w)).lists.map((l) => l.id)).toEqual([shown.id]);
    // Not even the owner finds their private lists here: this is discovery, their profile has them.
    expect((await find(owner, w)).lists.map((l) => l.id)).toEqual([shown.id]);
  });

  it("follows the owner's profile and blocks", async () => {
    const w = word('lprof');
    const owner = await signup(ctx().app);
    const friend = await signup(ctx().app);
    const stranger = await signup(ctx().app);
    const list = await makeList(owner, `${w} list`);
    expect((await find(stranger, w)).lists.map((l) => l.id)).toEqual([list.id]);

    await settings(owner, 'profile_visibility', 'followers');
    await sql(
      `INSERT INTO follows (follower_id, followee_id, status) VALUES ($1, $2, 'accepted')`,
      [friend.id, owner.id],
    );
    expect((await find(stranger, w)).lists).toEqual([]);
    expect((await find(null, w)).lists).toEqual([]);
    expect((await find(friend, w)).lists.map((l) => l.id)).toEqual([list.id]);

    await settings(owner, 'profile_visibility', 'public');
    await sql(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [
      owner.id,
      stranger.id,
    ]);
    expect((await find(stranger, w)).lists).toEqual([]);
  });
});

describe('search — reviews', () => {
  const write = async (
    author: SignedUpUser,
    body: string,
    options: { mediaId?: string; spoilers?: boolean; rating?: number } = {},
  ) => {
    const mediaId = options.mediaId ?? (await film(word('rv')));
    // The review snapshots the author's rating, so rate first.
    if (options.rating) {
      const rated = await as(author).put(`/v1/me/media/${mediaId}`, { rating: options.rating });
      expect(rated.statusCode, rated.body).toBe(200);
    }
    const res = await as(author).post('/v1/reviews', {
      mediaId,
      body,
      ...(options.spoilers ? { containsSpoilers: true } : {}),
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>();
  };

  it('finds the text of reviews, with a snippet, the work and the author', async () => {
    const w = word('rev');
    const author = await signup(ctx().app);
    const long = `${'Opening remarks that go on a while. '.repeat(10)}The ${w} sequence is unforgettable. ${'Closing remarks as well. '.repeat(10)}`;
    const review = await write(author, long, { rating: 90 });
    const result = await find(null, w);
    expect(result.reviews).toHaveLength(1);
    const hit: ReviewHit = result.reviews[0]!;
    expect(hit.id).toBe(review.id);
    expect(hit.author.id).toBe(author.id);
    expect(hit.rating).toBe(90);
    expect(hit.snippet).toContain(w);
    expect(hit.snippet.length).toBeLessThan(300);
    expect(hit.media.title).toBeTruthy();
  });

  it('never finds a review that contains spoilers', async () => {
    const w = word('spoil');
    const author = await signup(ctx().app);
    await write(author, `The ${w} twist is that he was dead.`, { spoilers: true });
    expect((await find(null, w)).reviews).toEqual([]);
    expect((await find(author, w)).reviews).toEqual([]);
    expect((await as(null).get(`/v1/search/reviews?q=${w}`)).json<Page<ReviewHit>>().items).toEqual(
      [],
    );
  });

  it('leaves out deleted, hidden and removed reviews, and reviews of hidden works', async () => {
    const w = word('rvis');
    const author = await signup(ctx().app);
    const kept = await write(author, `${w} kept`);
    const deleted = await write(author, `${w} deleted`);
    const hidden = await write(author, `${w} hidden`);
    const adultWork = await film(word('adult'));
    const onAdult = await write(author, `${w} on an adult work`, { mediaId: adultWork });
    expect((await as(author).del(`/v1/reviews/${deleted.id}`)).statusCode).toBe(204);
    await sql(`UPDATE reviews SET moderation_state = 'hidden' WHERE id = $1`, [hidden.id]);
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adultWork]);
    expect(onAdult.id).toBeTruthy();
    expect((await find(null, w)).reviews.map((r) => r.id)).toEqual([kept.id]);
  });

  it("follows the author's profile, and keeps the rating private when asked", async () => {
    const w = word('rpriv');
    const author = await signup(ctx().app);
    const reader = await signup(ctx().app);
    const review = await write(author, `${w} verdict`, { rating: 80 });
    expect((await find(reader, w)).reviews[0]!.rating).toBe(80);

    await settings(author, 'ratings_visibility', 'private');
    expect((await find(reader, w)).reviews[0]!.rating).toBeNull();
    expect((await find(author, w)).reviews[0]!.rating).toBe(80);

    await settings(author, 'profile_visibility', 'followers');
    expect((await find(reader, w)).reviews).toEqual([]);
    expect((await find(null, w)).reviews).toEqual([]);
    expect((await find(author, w)).reviews.map((r) => r.id)).toEqual([review.id]);
  });

  it('ranks by match, with likes as a tie-break', async () => {
    const w = word('rlike');
    const a = await signup(ctx().app);
    const b = await signup(ctx().app);
    const first = await write(a, `${w} first take`);
    const second = await write(b, `${w} second take`);
    await sql(`UPDATE reviews SET like_count = 40 WHERE id = $1`, [second.id]);
    expect((await find(null, w)).reviews.map((r) => r.id)).toEqual([second.id, first.id]);
  });
});

describe('search — access', () => {
  it('answers anonymous visitors, and does not set cookies or leak the viewer', async () => {
    const w = word('anon');
    await film(w);
    const res = await as(null).get(`/v1/search?q=${w}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('shares the work with the pickers: /media?q= ranks the same way', async () => {
    const w = word('picker');
    const loose = await film(`The ${w} Years`);
    const exact = await film(w);
    const res = await as(null).get(`/v1/media?q=${w}`);
    expect(res.json<Page<MediaSummary>>().items.map((item) => item.id)).toEqual([exact, loose]);
    expect(titles(res.json<Page<MediaSummary>>().items)).toHaveLength(2);
  });
});
