import { TASTE_MIN_TITLES, type TasteTrait } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup } from './support/auth';
import { tasteHelpers } from './support/taste';

const ctx = useTestApp();
const t = tasteHelpers(ctx);
const { as, sql, works } = t;

const ids = (traits: TasteTrait[]) => traits.map((trait) => trait.label);

describe('Taste DNA', () => {
  it('is empty and not ready for a new account, and a 404 for nobody', async () => {
    const user = await signup(ctx().app);
    const profile = await t.profileOf(null, user);
    expect(profile).toMatchObject({
      username: user.username,
      ready: false,
      titles: 0,
      rated: 0,
      computedAt: null,
      mix: [],
      traits: {
        genres: [],
        formats: [],
        decades: [],
        directors: [],
        creators: [],
        actors: [],
        artists: [],
      },
    });
    expect((await as(null).get('/v1/users/nobody_here_1/taste')).statusCode).toBe(404);
  });

  it('reads a person who loves one kind of film as that kind of film', async () => {
    const user = await signup(ctx().app);
    const villeneuve = await works.person('Denis Villeneuve');
    const once = await works.person('Someone Who Directed Once');
    const scifi = [];
    for (let index = 0; index < 5; index += 1) {
      scifi.push(
        await t.film({ genres: ['science-fiction', 'drama'], director: villeneuve, year: 2015 }),
      );
    }
    const lone = await t.film({ genres: ['comedy'], director: once, year: 1995 });
    for (const id of scifi) await t.rate(user, id, 90);
    await t.rate(user, lone, 60);

    const profile = await t.profileOf(null, user);
    expect(profile.ready).toBe(true);
    expect(profile.titles).toBe(6);
    expect(profile.rated).toBe(6);
    expect(profile.computedAt).not.toBeNull();
    expect(profile.mix.map((trait) => trait.key)).toEqual(['film']);

    // Science fiction leads, strongest reads 100, a genre seen once is a faint thread.
    expect(profile.traits.genres[0]).toMatchObject({
      type: 'genre',
      label: 'Science Fiction',
      slug: 'science-fiction',
      strength: 100,
      works: 5,
      average: 4.5,
    });
    const comedy = profile.traits.genres.find((trait) => trait.label === 'Comedy')!;
    expect(comedy.strength).toBeLessThan(profile.traits.genres[0]!.strength);
    expect(comedy.works).toBe(1);

    // A director counts from two titles; one film is not a trait.
    expect(ids(profile.traits.directors)).toEqual(['Denis Villeneuve']);
    expect(profile.traits.directors[0]).toMatchObject({
      works: 5,
      domain: 'screen',
      strength: 100,
    });
    expect(ids(profile.traits.decades)).toContain('2010s');
    expect(ids(profile.traits.decades)).toContain('1990s');
  });

  it('puts the strongest of each type at 100 and sorts the rest below it', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 4; index += 1) {
      await t.rate(user, await t.film({ genres: ['horror'] }), 80);
    }
    for (let index = 0; index < 2; index += 1) {
      await t.rate(user, await t.film({ genres: ['western'] }), 80);
    }
    const profile = await t.profileOf(null, user);
    const strengths = profile.traits.genres.map((trait) => trait.strength);
    expect(strengths[0]).toBe(100);
    expect(strengths).toEqual([...strengths].sort((a, b) => b - a));
    expect(profile.traits.genres.map((trait) => trait.label).slice(0, 2)).toEqual([
      'Horror',
      'Western',
    ]);
  });

  it('weights what a person rates above their own average above what they rate below it', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 4; index += 1) {
      await t.rate(user, await t.film({ genres: ['musical'] }), 100);
      await t.rate(user, await t.film({ genres: ['war'] }), 30);
    }
    const profile = await t.profileOf(null, user);
    const strength = (label: string) =>
      profile.traits.genres.find((trait) => trait.label === label)!.strength;
    expect(strength('Musical')).toBe(100);
    expect(strength('War')).toBeLessThan(100);
    expect(profile.traits.genres.find((trait) => trait.label === 'War')!.average).toBe(1.5);
  });

  it('sees a change at once, without waiting for a job', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < TASTE_MIN_TITLES; index += 1) {
      await t.watch(user, await t.film({ genres: ['drama'] }));
    }
    const before = await t.profileOf(null, user);
    expect(before.ready).toBe(true);
    expect(before.rated).toBe(0);
    await t.rate(user, await t.film({ genres: ['crime'] }), 100);
    const after = await t.profileOf(null, user);
    expect(after.titles).toBe(TASTE_MIN_TITLES + 1);
    expect(after.rated).toBe(1);
    expect(ids(after.traits.genres)).toContain('Crime');
    expect(after.computedAt! >= before.computedAt!).toBe(true);
  });

  it('is not ready below the minimum number of titles, and then is', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < TASTE_MIN_TITLES - 1; index += 1) {
      await t.rate(user, await t.film(), 70);
    }
    expect((await t.profileOf(null, user)).ready).toBe(false);
    await t.rate(user, await t.film(), 70);
    expect((await t.profileOf(null, user)).ready).toBe(true);
  });

  it('empties when everything is taken back', async () => {
    const user = await signup(ctx().app);
    const films = [];
    for (let index = 0; index < 6; index += 1) films.push(await t.film({ genres: ['fantasy'] }));
    for (const id of films) await t.rate(user, id, 80);
    expect((await t.profileOf(null, user)).traits.genres).not.toHaveLength(0);
    for (const id of films) {
      const res = await as(user).del(`/v1/me/media/${id}`);
      expect(res.statusCode, res.body).toBeLessThan(300);
    }
    const profile = await t.profileOf(null, user);
    expect(profile).toMatchObject({ ready: false, titles: 0, mix: [] });
    expect(profile.traits.genres).toEqual([]);
  });

  it('counts anime, series and albums as the kinds they are', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 3; index += 1) {
      await t.rate(user, await t.film({ genres: ['fantasy'], formats: ['anime'] }), 90);
    }
    const album = await works.album(3);
    await t.rate(user, album.album, 90);
    await works.tag(album.album, 'jazz');
    const series = await works.series([2]);
    await t.rate(user, series.series, 80);
    await t.rate(user, await t.film(), 70);
    const profile = await t.profileOf(null, user);
    expect(profile.mix.map((trait) => trait.label).sort()).toEqual(
      ['Albums', 'Anime', 'Films', 'Series'].sort(),
    );
    expect(profile.mix[0]!.label).toBe('Anime');
    expect(ids(profile.traits.formats)).toEqual(['Anime']);
  });
});

describe('who may read it', () => {
  async function person() {
    const user = await signup(ctx().app);
    for (let index = 0; index < 6; index += 1) await t.rate(user, await t.film(), 80);
    return user;
  }

  it('is open to anyone when the diary and ratings are public', async () => {
    const owner = await person();
    const stranger = await signup(ctx().app);
    expect((await t.profileRaw(null, owner)).statusCode).toBe(200);
    expect((await t.profileRaw(stranger, owner)).statusCode).toBe(200);
  });

  it('is a 404 for everyone but the owner when the diary is private', async () => {
    const owner = await person();
    const stranger = await signup(ctx().app);
    await t.hide(owner, { diaryVisibility: 'private' });
    expect((await t.profileRaw(null, owner)).statusCode).toBe(404);
    expect((await t.profileRaw(stranger, owner)).statusCode).toBe(404);
    expect((await t.profileRaw(owner, owner)).statusCode).toBe(200);
  });

  it('is a 404 when the ratings are private even though the diary is public', async () => {
    const owner = await person();
    const stranger = await signup(ctx().app);
    await t.hide(owner, { ratingsVisibility: 'private' });
    expect((await t.profileRaw(stranger, owner)).statusCode).toBe(404);
    expect((await t.profileRaw(owner, owner)).statusCode).toBe(200);
  });

  it('follows the followers-only setting', async () => {
    const owner = await person();
    const follower = await signup(ctx().app);
    const stranger = await signup(ctx().app);
    await t.hide(owner, { ratingsVisibility: 'followers' });
    expect((await as(follower).post(`/v1/users/${owner.username}/follow`)).statusCode).toBeLessThan(
      300,
    );
    expect((await t.profileRaw(follower, owner)).statusCode).toBe(200);
    expect((await t.profileRaw(stranger, owner)).statusCode).toBe(404);
  });

  it('is a 404 for a block in either direction and for a private account', async () => {
    const owner = await person();
    const blocker = await signup(ctx().app);
    await as(blocker).post(`/v1/users/${owner.username}/block`);
    expect((await t.profileRaw(blocker, owner)).statusCode).toBe(404);
    expect((await t.profileRaw(owner, blocker)).statusCode).toBe(404);

    const privateOwner = await person();
    await t.hide(privateOwner, { requireFollowApproval: true });
    const stranger = await signup(ctx().app);
    expect((await t.profileRaw(stranger, privateOwner)).statusCode).toBe(404);
  });

  it('is gone with a deactivated account and hides nothing about anyone else', async () => {
    const owner = await person();
    const res = await as(owner).post('/v1/me/deactivate', { password: owner.password });
    expect(res.statusCode, res.body).toBeLessThan(300);
    expect((await t.profileRaw(null, owner)).statusCode).toBe(404);
  });
});

describe('how it is kept', () => {
  it('is stored as unit-length weights per type', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 6; index += 1) {
      await t.rate(
        user,
        await t.film({ genres: ['drama', index % 2 ? 'comedy' : 'crime'] }),
        70 + (index % 4) * 10,
      );
    }
    await t.profileOf(null, user);
    const rows = await sql<{ feature_type: string; length: number }>(
      `SELECT feature_type, sqrt(sum(weight::float8 ^ 2)) AS length
       FROM user_taste_features WHERE user_id = $1 GROUP BY feature_type`,
      [user.id],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.length).toBeCloseTo(1, 4);
  });

  it('can be verified against a fresh work-out, and repaired when it is wrong', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 6; index += 1)
      await t.rate(user, await t.film({ genres: ['crime'] }), 90);
    await t.profileOf(null, user);
    const { taste } = ctx().app.services;
    expect(await taste.verify(user.id)).toBe(0);

    await sql(
      `UPDATE user_taste_features SET works = works + 1 WHERE user_id = $1 AND feature_type = 'genre'`,
      [user.id],
    );
    expect(await taste.verify(user.id)).toBeGreaterThan(0);
    await taste.refresh(user.id);
    expect(await taste.verify(user.id)).toBe(0);
  });

  it('is worked out by the job for someone nobody has looked at', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 6; index += 1)
      await t.rate(user, await t.film({ genres: ['history'] }), 80);
    const [none] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_taste WHERE user_id = $1`,
      [user.id],
    );
    expect(none!.n).toBe(0);
    const { refreshed } = await ctx().app.services.taste.refreshDue();
    expect(refreshed).toBeGreaterThanOrEqual(1);
    const [row] = await sql<{ titles: number }>(
      `SELECT titles FROM user_taste WHERE user_id = $1`,
      [user.id],
    );
    expect(row!.titles).toBe(6);
    // Nothing is due any more, so the next run does nothing for them.
    await ctx().app.services.taste.refreshDue();
    expect(await ctx().app.services.taste.verify(user.id)).toBe(0);
  });

  it('survives a burst of readers of a stale profile', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 6; index += 1)
      await t.rate(user, await t.film({ genres: ['sports'] }), 80);
    const responses = await Promise.all(Array.from({ length: 8 }, () => t.profileRaw(null, user)));
    expect(responses.map((res) => res.statusCode)).toEqual(new Array<number>(8).fill(200));
    expect(await ctx().app.services.taste.verify(user.id)).toBe(0);
  });

  it('goes with the account', async () => {
    const user = await signup(ctx().app);
    for (let index = 0; index < 6; index += 1) await t.rate(user, await t.film(), 80);
    await t.profileOf(null, user);
    await sql(`DELETE FROM users WHERE id = $1`, [user.id]);
    for (const table of ['user_taste', 'user_taste_features']) {
      const [row] = await sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`,
        [user.id],
      );
      expect(row!.n, table).toBe(0);
    }
  });
});
