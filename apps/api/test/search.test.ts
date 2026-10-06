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

describe('search: works', () => {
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

  it('searches by a single letter or digit: the title that is it, then the words that start with it', async () => {
    const letter = await film('Q');
    const digit = await film('7');
    expect((await find(null, 'q')).works[0]!.id).toBe(letter);
    expect((await find(null, '  q  ')).works[0]!.id).toBe(letter);
    expect((await find(null, '7')).works[0]!.id).toBe(digit);
    // Every kind of result answers a single letter, from its own endpoint too.
    for (const type of ['works', 'songs', 'artists', 'people', 'members', 'lists', 'reviews']) {
      const res = await as(null).get(`/v1/search/${type}?q=a`);
      expect(res.statusCode, `${type}: ${res.body}`).toBe(200);
      expect(res.json<Page<unknown>>().items.length, type).toBeLessThanOrEqual(20);
    }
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

  it('keeps songs out of works unless a kind is named, and honours the kind filter', async () => {
    const w = word('trk');
    const { album, tracks } = await works.album(2);
    await sql(`UPDATE media SET title = $2 WHERE id = $1`, [album, `${w} album`]);
    await sql(`UPDATE media SET title = $2 WHERE id = $1`, [tracks[0], `${w} track`]);
    const f = await film(`${w} film`);
    const all = await find(null, w);
    expect(new Set(all.works.map((work) => work.id))).toEqual(new Set([album, f]));
    expect(all.songs.map((song) => song.id)).toEqual([tracks[0]]);
    expect((await find(null, w, '&kind=album')).works.map((work) => work.id)).toEqual([album]);
    // Naming the kind still reaches songs through works, as it always did.
    expect((await find(null, w, '&kind=track')).works.map((work) => work.id)).toEqual([tracks[0]]);
  });

  it('is safe against query syntax and refuses nothing, spaces and too much', async () => {
    for (const q of ['&|!():*<>', "'; DROP TABLE media; --", '\\\\', '%_%', '"quoted"']) {
      const res = await as(null).get(`/v1/search?q=${encodeURIComponent(q)}`);
      expect(res.statusCode, `${q}: ${res.body}`).toBe(200);
    }
    expect((await find(null, '&&&')).works).toEqual([]);
    for (const q of ['', ' ', '   ']) {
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
    expect(both.more).toMatchObject({
      works: true,
      songs: false,
      artists: false,
      people: false,
      members: false,
    });
    expect(both.songs).toEqual([]);
    expect(both.artists).toEqual([]);
    expect(both.members).toEqual([]);
    const only = await find(null, w, '&types=people');
    expect(only.works).toEqual([]);
    expect((await as(null).get(`/v1/search?q=${w}&types=nope`)).statusCode).toBe(400);
    expect((await as(null).get(`/v1/search?q=${w}&limit=999`)).statusCode).toBe(400);
  });
});

describe('search: people', () => {
  it('finds people and bands by name, accents ignored, and not merged-away ones', async () => {
    const w = word('pers');
    const real = await works.person(`Zoë ${w}`);
    const gone = await works.person(`Zoe ${w} Duplicate`);
    await sql(`UPDATE people SET merged_into_id = $2 WHERE id = $1`, [gone, real]);
    const result = await find(null, `zoe ${w}`);
    expect(result.people.map((person: PersonSummary) => person.id)).toEqual([real]);
  });
});

describe('search: songs', () => {
  /** An album with one track per title, named as given. */
  const songsNamed = async (...titles: string[]) => {
    const made = await works.album(titles.length);
    for (const [index, title] of titles.entries()) {
      await sql(`UPDATE media SET title = $2 WHERE id = $1`, [made.tracks[index], title]);
    }
    return made;
  };

  it('finds a song by its title, with its artist as the byline', async () => {
    const w = word('ballad');
    const singer = await works.person(`Ada ${w}`);
    const { tracks } = await songsNamed(`${w} Lullaby`, 'Unrelated');
    await works.credit(tracks[0]!, singer, 'artist');
    await sql(`UPDATE media_credits SET is_primary = true WHERE media_id = $1`, [tracks[0]]);
    const result = await find(null, `${w} lull`);
    expect(result.songs.map((song) => song.id)).toEqual([tracks[0]]);
    expect(result.songs[0]).toMatchObject({ kind: 'track', byline: `Ada ${w}` });
    expect(result.works).toEqual([]);
    const page = await as(null).get(`/v1/search/songs?q=${w}`);
    expect(page.json<Page<MediaSummary>>().items.map((song) => song.id)).toEqual([tracks[0]]);
  });

  it('finds the songs of an artist by the name: the better known album first, featured ones last', async () => {
    const w = word('chorus');
    const singer = await works.person(`${w} Voss`);
    const loved = await songsNamed('Moonlight', 'Harbour');
    const quiet = await songsNamed('Duet');
    await works.credit(loved.tracks[0]!, singer, 'artist');
    await works.credit(loved.tracks[1]!, singer, 'artist');
    await works.credit(quiet.tracks[0]!, singer, 'featured_artist');
    // Only an album keeps engagement; its songs share it.
    await setPopularity(loved.album, 5_000);
    const expected = [...loved.tracks, ...quiet.tracks];
    // None of the titles holds the name: only the credit finds them.
    expect((await find(null, `${w} voss`)).songs.map((song) => song.id)).toEqual(expected);
    // A part of the name is enough, and counts for less than the whole name.
    expect((await find(null, w)).songs.map((song) => song.id)).toEqual(expected);
    // Words in any order.
    expect((await find(null, `VOSS ${w}`)).songs.map((song) => song.id)).toHaveLength(3);
  });

  it("keeps the songs of one album in the album's order when they rank the same", async () => {
    const w = word('refrain');
    const singer = await works.person(`${w} Lund`);
    // The same title, so that nothing but the order of the album can tell them apart.
    const album = await songsNamed('Interlude', 'Interlude', 'Interlude');
    for (const track of album.tracks) await works.credit(track, singer, 'artist');
    // Put the songs out of order by id: the album's own order is what counts.
    await sql(`UPDATE media SET position = 90 WHERE id = $1`, [album.tracks[0]]);
    await sql(`UPDATE media SET position = 91 WHERE id = $1`, [album.tracks[1]]);
    await sql(`UPDATE media SET position = 1 WHERE id = $1`, [album.tracks[2]]);
    await sql(`UPDATE media SET position = 2 WHERE id = $1`, [album.tracks[0]]);
    await sql(`UPDATE media SET position = 3 WHERE id = $1`, [album.tracks[1]]);
    const found = (await find(null, `${w} lund`)).songs.map((song) => song.id);
    expect(found).toEqual([album.tracks[2], album.tracks[0], album.tracks[1]]);
  });

  it('puts a song with the title above a song only credited to the name', async () => {
    const w = word('anthem');
    const band = await works.person(`${w} Band`);
    const { album, tracks } = await songsNamed(w, 'Other song');
    await works.credit(tracks[1]!, band, 'artist');
    await setPopularity(album, 5_000);
    expect((await find(null, w)).songs.map((song) => song.id)).toEqual([tracks[0], tracks[1]]);
  });

  it('finds the albums of an artist in works, and not through other kinds of credit', async () => {
    const w = word('vinyl');
    const singer = await works.person(`${w} Reed`);
    const director = await works.person(`${w} Reed Junior`);
    const { album } = await works.album(1);
    const other = await works.album(1);
    const f = await film('A film without the name');
    await works.credit(album, singer, 'artist');
    await works.credit(other.album, director, 'director');
    await works.credit(f, singer, 'artist');
    // The album of a singer: not an album a director was credited on, and never a film.
    expect((await find(null, `${w} reed`)).works.map((work) => work.id)).toEqual([album]);
  });

  it('leaves out credits of merged people, and works that are adult or merged', async () => {
    const w = word('ghost');
    const live = await works.person(`${w} Live`);
    const dup = await works.person(`${w} Live Duplicate`);
    await sql(`UPDATE people SET merged_into_id = $2 WHERE id = $1`, [dup, live]);
    const { tracks } = await songsNamed('Shown', 'Adult', 'By the duplicate');
    await works.credit(tracks[0]!, live, 'artist');
    await works.credit(tracks[1]!, live, 'artist');
    await works.credit(tracks[2]!, dup, 'artist');
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [tracks[1]]);
    expect((await find(null, `${w} live`)).songs.map((song) => song.id)).toEqual([tracks[0]]);
  });

  it('does not read a short word as a name, unless it is the whole name', async () => {
    const exact = await works.person('Qzx');
    const longer = await works.person('Qzxo Quartet');
    const { tracks } = await songsNamed('First', 'Second');
    await works.credit(tracks[0]!, exact, 'artist');
    await works.credit(tracks[1]!, longer, 'artist');
    expect((await find(null, 'qzx')).songs.map((song) => song.id)).toEqual([tracks[0]]);
    // With more letters, the longer name is a match too.
    expect((await find(null, 'qzxo')).songs.map((song) => song.id)).toEqual([tracks[1]]);
  });

  it('pages songs like any other result', async () => {
    const w = word('cassette');
    const { tracks } = await songsNamed(
      ...Array.from({ length: 25 }, (_, index) => `${w} ${index}`),
    );
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await as(null).get(
        `/v1/search/songs?q=${w}&limit=10${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(res.statusCode, res.body).toBe(200);
      const page: Page<MediaSummary> = res.json();
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen)).toEqual(new Set(tracks));
  });

  it('is what the pickers offer too: /media?q= still finds songs', async () => {
    const w = word('jukebox');
    const { tracks } = await songsNamed(`${w} tune`);
    const res = await as(null).get(`/v1/media?q=${w}`);
    expect(res.json<Page<MediaSummary>>().items.map((item) => item.id)).toEqual(tracks);
  });
});

describe('search: artists and cast and crew', () => {
  const setup = async (name: string) => {
    const w = word(name);
    const { tracks } = await works.album(1);
    const f = await film(`A film of ${w}`);
    const singer = await works.person(`${w} Singer`);
    const actor = await works.person(`${w} Actor`);
    const both = await works.person(`${w} Both`);
    const nobody = await works.person(`${w} Nobody`);
    await works.credit(tracks[0]!, singer, 'artist');
    await works.credit(tracks[0]!, both, 'songwriter');
    await works.credit(f, actor, 'cast');
    await works.credit(f, both, 'cast');
    return { w, singer, actor, both, nobody };
  };
  const ids = (people: PersonSummary[]) => new Set(people.map((person) => person.id));

  it('finds the people credited on music as artists, and everyone else as cast and crew', async () => {
    const { w, singer, actor, both, nobody } = await setup('quartz');
    const result = await find(null, w);
    expect(ids(result.artists)).toEqual(new Set([singer, both]));
    // A person with both kinds of credit is in both; one with no credit yet is crew.
    expect(ids(result.people)).toEqual(new Set([actor, both, nobody]));
  });

  it('serves each as a page of its own', async () => {
    const { w, singer, actor, both, nobody } = await setup('mango');
    const artists = await as(null).get(`/v1/search/artists?q=${w}`);
    expect(artists.statusCode, artists.body).toBe(200);
    expect(ids(artists.json<Page<PersonSummary>>().items)).toEqual(new Set([singer, both]));
    const people = await as(null).get(`/v1/search/people?q=${w}`);
    expect(ids(people.json<Page<PersonSummary>>().items)).toEqual(new Set([actor, both, nobody]));
    const only = await find(null, w, '&types=artists');
    expect(ids(only.artists)).toEqual(new Set([singer, both]));
    expect(only.people).toEqual([]);
  });

  it('keeps the people pickers on everyone', async () => {
    const { w, singer, actor, both, nobody } = await setup('tundra');
    const res = await as(null).get(`/v1/people?q=${w}`);
    expect(ids(res.json<Page<PersonSummary>>().items)).toEqual(
      new Set([singer, actor, both, nobody]),
    );
  });

  it('puts the whole name first, and leaves out merged-away people', async () => {
    const w = word('virtuoso');
    const { tracks } = await works.album(1);
    const exact = await works.person(w);
    const looser = await works.person(`${w} and the Others`);
    const gone = await works.person(`${w} Duplicate`);
    for (const person of [exact, looser, gone]) await works.credit(tracks[0]!, person, 'artist');
    await sql(`UPDATE people SET merged_into_id = $2 WHERE id = $1`, [gone, exact]);
    expect((await find(null, w)).artists.map((person) => person.id)).toEqual([exact, looser]);
  });
});

describe('search: members', () => {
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

describe('search: lists', () => {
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

describe('search: reviews', () => {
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

  it('searches the text of reviews from a word of two letters, not from a single letter', async () => {
    const w = word('zzr');
    const author = await signup(ctx().app);
    await write(author, `The ${w} sequence is unforgettable.`);
    // One letter starts a word in almost every review: nothing useful, and costly to rank.
    expect((await find(null, 'z')).reviews).toEqual([]);
    expect((await as(null).get('/v1/search/reviews?q=z')).json<Page<ReviewHit>>()).toEqual({
      items: [],
      nextCursor: null,
    });
    expect((await find(null, 'z z')).reviews).toEqual([]);
    // Two letters, or a longer word anywhere in the query, search them.
    expect((await find(null, 'zz')).reviews.length).toBeGreaterThan(0);
    expect((await find(null, `z ${w}`)).reviews).toHaveLength(1);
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

describe('search: access', () => {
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
