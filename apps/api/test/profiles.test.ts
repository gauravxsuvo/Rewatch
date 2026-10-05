import type { Favourites, Me, Profile } from '@rewatch/contracts';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_ORIGIN, useTestApp } from './support/app';
import { browser, login, signup, type SignedUpUser } from './support/auth';
import { mediaId, seedCatalog } from './support/catalog';

const ctx = useTestApp();

beforeAll(async () => {
  await seedCatalog(ctx);
});

const sql = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) =>
  ctx()
    .database.pool.query<R>(text, params)
    .then((r) => r.rows);

function as(user: SignedUpUser | null) {
  const headers = user ? browser(user.cookie) : { origin: TEST_ORIGIN };
  const remoteAddress = user?.ip ?? '127.0.0.1';
  return {
    get: (url: string) => ctx().app.inject({ method: 'GET', url, headers, remoteAddress }),
    patch: (url: string, payload: Record<string, unknown>) =>
      ctx().app.inject({ method: 'PATCH', url, headers, remoteAddress, payload }),
    put: (url: string, payload: unknown, contentType = 'application/json') =>
      ctx().app.inject({
        method: 'PUT',
        url,
        headers: { ...headers, 'content-type': contentType },
        remoteAddress,
        payload: payload as string,
      }),
    del: (url: string) => ctx().app.inject({ method: 'DELETE', url, headers, remoteAddress }),
  };
}

const personId = async (slug: string) =>
  (await sql<{ id: string }>('SELECT id FROM people WHERE slug = $1', [slug]))[0]!.id;

async function jpeg(width: number, height: number, withSecretExif = false): Promise<Buffer> {
  let image = sharp({ create: { width, height, channels: 3, background: '#336699' } }).jpeg();
  if (withSecretExif) image = image.withExif({ IFD0: { Copyright: 'SECRET-LOCATION' } });
  return image.toBuffer();
}

describe('profile', () => {
  it('starts empty and can be edited with validation and normalisation', async () => {
    const user = await signup(ctx().app);
    const initial = (await as(null).get(`/v1/users/${user.username}`)).json<Profile>();
    expect(initial).toMatchObject({
      username: user.username,
      displayName: null,
      bio: null,
      isPrivate: false,
      counts: { followers: 0, following: 0 },
      relationship: null,
      access: { details: true, favourites: true, connections: true },
    });

    const res = await as(user).patch('/v1/me/profile', {
      displayName: '  Ada  ',
      bio: 'Line one\r\n\r\n\r\n\r\nLine two',
      pronouns: 'she/her',
      websiteUrl: 'ada.example.com',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Profile>()).toMatchObject({
      displayName: 'Ada',
      bio: 'Line one\n\nLine two',
      pronouns: 'she/her',
      websiteUrl: 'https://ada.example.com',
      relationship: { isSelf: true },
    });

    // Partial update; an empty string clears a field.
    const cleared = await as(user).patch('/v1/me/profile', { pronouns: '' });
    expect(cleared.json<Profile>()).toMatchObject({ pronouns: null, displayName: 'Ada' });
  });

  it('clears a field sent as null, as a form that sends what it validated does', async () => {
    const user = await signup(ctx().app);
    await as(user).patch('/v1/me/profile', {
      displayName: 'Ada',
      bio: 'Hello',
      pronouns: 'she/her',
      location: 'London',
      websiteUrl: 'https://ada.example.com',
    });
    const res = await as(user).patch('/v1/me/profile', {
      displayName: null,
      bio: null,
      pronouns: null,
      location: null,
      websiteUrl: null,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Profile>()).toMatchObject({
      displayName: null,
      bio: null,
      pronouns: null,
      location: null,
      websiteUrl: null,
    });

    // An empty website still clears it, and it never reads as an invalid input.
    await as(user).patch('/v1/me/profile', { websiteUrl: 'ada.example.com' });
    const empty = await as(user).patch('/v1/me/profile', { websiteUrl: '' });
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.json<Profile>().websiteUrl).toBeNull();
  });

  it('keeps social links as usernames, builds the links, and replaces the whole set', async () => {
    const user = await signup(ctx().app);
    expect((await as(null).get(`/v1/users/${user.username}`)).json<Profile>().socials).toEqual([]);

    const res = await as(user).patch('/v1/me/profile', {
      socials: [
        { platform: 'github', value: 'https://github.com/ada' },
        { platform: 'instagram', value: '@ada.codes' },
        { platform: 'mastodon', value: '@Ada@Mastodon.Social' },
        { platform: 'letterboxd', value: 'letterboxd.com/adafilms/' },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    // Listed in the order places are listed, whatever order they were sent in.
    expect(res.json<Profile>().socials).toEqual([
      { platform: 'instagram', handle: 'ada.codes', url: 'https://www.instagram.com/ada.codes' },
      { platform: 'mastodon', handle: 'Ada@mastodon.social', url: 'https://mastodon.social/@Ada' },
      { platform: 'letterboxd', handle: 'adafilms', url: 'https://letterboxd.com/adafilms' },
      { platform: 'github', handle: 'ada', url: 'https://github.com/ada' },
    ]);
    // Public, so anyone sees them.
    expect(
      (await as(null).get(`/v1/users/${user.username}`))
        .json<Profile>()
        .socials.map((s) => s.platform),
    ).toEqual(['instagram', 'mastodon', 'letterboxd', 'github']);

    // A profile edit that leaves socials out leaves them alone; a new list replaces them all.
    await as(user).patch('/v1/me/profile', { bio: 'Hi' });
    expect((await as(user).get(`/v1/users/${user.username}`)).json<Profile>().socials).toHaveLength(
      4,
    );
    const replaced = await as(user).patch('/v1/me/profile', {
      socials: [{ platform: 'x', value: 'ada_l' }],
    });
    expect(replaced.json<Profile>().socials).toEqual([
      { platform: 'x', handle: 'ada_l', url: 'https://x.com/ada_l' },
    ]);
    const none = await as(user).patch('/v1/me/profile', { socials: [] });
    expect(none.json<Profile>().socials).toEqual([]);
  });

  it('refuses social links that are not what they say, and each place twice', async () => {
    const user = await signup(ctx().app);
    const bad: Array<{ socials: Array<{ platform: string; value: string }> }> = [
      { socials: [{ platform: 'instagram', value: 'javascript:alert(1)' }] },
      { socials: [{ platform: 'instagram', value: 'https://evil.example/ada' }] },
      { socials: [{ platform: 'x', value: 'way_too_long_for_an_x_name' }] },
      { socials: [{ platform: 'x', value: 'https://instagram.com/ada' }] },
      { socials: [{ platform: 'bluesky', value: 'ada' }] },
      { socials: [{ platform: 'mastodon', value: '@ada' }] },
      { socials: [{ platform: 'myspace', value: 'ada' }] },
      { socials: [{ platform: 'github', value: '' }] },
      {
        socials: [
          { platform: 'github', value: 'ada' },
          { platform: 'github', value: 'ada2' },
        ],
      },
    ];
    for (const payload of bad) {
      const res = await as(user).patch('/v1/me/profile', payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
  });

  it('shows social links only to people who may see the profile details', async () => {
    const owner = await signup(ctx().app);
    await as(owner).patch('/v1/me/profile', { socials: [{ platform: 'github', value: 'ada' }] });
    await as(owner).patch('/v1/me/settings', { profileVisibility: 'followers' });
    const stranger = await signup(ctx().app);
    const seen = (await as(stranger).get(`/v1/users/${owner.username}`)).json<Profile>();
    expect(seen.access.details).toBe(false);
    expect(seen.socials).toEqual([]);
    expect(
      (await as(owner).get(`/v1/users/${owner.username}`)).json<Profile>().socials,
    ).toHaveLength(1);
  });

  it('rejects dangerous or oversized input', async () => {
    const user = await signup(ctx().app);
    const bad = [
      { websiteUrl: 'javascript:alert(1)' },
      { websiteUrl: 'ftp://files.example.com' },
      { displayName: 'x'.repeat(51) },
      { bio: 'y'.repeat(501) },
      { displayName: 'two\nlines' },
      { displayName: 'bidi‮trick' },
    ];
    for (const payload of bad) {
      const res = await as(user).patch('/v1/me/profile', payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
  });

  it('shows the display name and avatar in /me and on login', async () => {
    const user = await signup(ctx().app);
    await as(user).patch('/v1/me/profile', { displayName: 'Shown' });
    const me = (await as(user).get('/v1/me')).json<Me>();
    expect(me).toMatchObject({ displayName: 'Shown', avatarUrl: null });
    const res = await login(ctx().app, user.username, user.password);
    expect(res.json().user.displayName).toBe('Shown');
  });

  it('requires a session to edit', async () => {
    expect((await as(null).patch('/v1/me/profile', { bio: 'x' })).statusCode).toBe(401);
  });
});

describe('favourites', () => {
  it('replaces an ordered category and shows it on the profile', async () => {
    const user = await signup(ctx().app);
    const ids = [
      await mediaId(ctx, 'film', 'arrival'),
      await mediaId(ctx, 'film', 'parasite'),
      await mediaId(ctx, 'film', 'moonlight'),
    ];
    const res = await as(user).put('/v1/me/favourites/film', {
      items: ids.map((id) => ({ mediaId: id })),
    });
    expect(res.statusCode, res.body).toBe(200);
    const film = res.json<Favourites>().categories.find((c) => c.category === 'film')!;
    expect(film.items.map((i) => [i.position, i.media?.title])).toEqual([
      [1, 'Arrival'],
      [2, 'Parasite'],
      [3, 'Moonlight'],
    ]);

    // Reorder and shrink.
    await as(user).put('/v1/me/favourites/film', {
      items: [{ mediaId: ids[2] }, { mediaId: ids[0] }],
    });
    const shown = (await as(null).get(`/v1/users/${user.username}/favourites`)).json<Favourites>();
    expect(shown.categories.map((c) => c.category)).toEqual([
      'film',
      'series',
      'anime',
      'album',
      'track',
      'artist',
    ]);
    expect(shown.categories[0]!.items.map((i) => i.media?.title)).toEqual(['Moonlight', 'Arrival']);
  });

  it('enforces kinds per category, anime by format, and artists as people', async () => {
    const user = await signup(ctx().app);
    const put = (category: string, items: unknown[]) =>
      as(user).put(`/v1/me/favourites/${category}`, { items });
    const spirited = await mediaId(ctx, 'film', 'spirited-away');
    const arrival = await mediaId(ctx, 'film', 'arrival');
    const bebop = await mediaId(ctx, 'series', 'cowboy-bebop');

    expect((await put('anime', [{ mediaId: spirited }, { mediaId: bebop }])).statusCode).toBe(200);
    const notAnime = await put('anime', [{ mediaId: arrival }]);
    expect(notAnime.json().error).toMatchObject({
      code: 'invalid_favourite',
      details: { fields: [{ path: 'body.items.0' }] },
    });
    expect((await put('series', [{ mediaId: arrival }])).json().error.code).toBe(
      'invalid_favourite',
    );
    expect((await put('film', [{ personId: await personId('radiohead') }])).json().error.code).toBe(
      'invalid_favourite',
    );
    expect((await put('artist', [{ mediaId: arrival }])).json().error.code).toBe(
      'invalid_favourite',
    );
    expect((await put('artist', [{ personId: await personId('radiohead') }])).statusCode).toBe(200);
    expect(
      (await put('film', [{ mediaId: arrival }, { mediaId: arrival }])).json().error.code,
    ).toBe('invalid_favourite');
    expect(
      (await put('film', [{ mediaId: '0190a000-0000-7000-8000-000000000000' }])).json().error.code,
    ).toBe('invalid_favourite');
    const six = Array.from({ length: 6 }, () => ({ mediaId: arrival }));
    expect((await put('film', six)).json().error.code).toBe('validation_failed');
    expect((await put('films', [])).statusCode).toBe(400);
  });

  it('respects favourites visibility', async () => {
    const owner = await signup(ctx().app);
    await as(owner).put('/v1/me/favourites/film', {
      items: [{ mediaId: await mediaId(ctx, 'film', 'dune') }],
    });
    await as(owner).patch('/v1/me/settings', { favouritesVisibility: 'private' });
    const stranger = await signup(ctx().app);
    expect((await as(stranger).get(`/v1/users/${owner.username}/favourites`)).statusCode).toBe(404);
    expect(
      (await as(stranger).get(`/v1/users/${owner.username}`)).json<Profile>().access.favourites,
    ).toBe(false);
    expect((await as(owner).get(`/v1/users/${owner.username}/favourites`)).statusCode).toBe(200);
  });
});

describe('avatar and banner uploads', () => {
  it('re-encodes images to WebP at a fixed size and strips metadata', async () => {
    const user = await signup(ctx().app);
    const res = await as(user).put('/v1/me/avatar', await jpeg(900, 600, true), 'image/jpeg');
    expect(res.statusCode, res.body).toBe(200);
    const { url } = res.json<{ url: string }>();
    expect(url).toMatch(/^\/v1\/files\/avatars\/[0-9a-f-]{36}\.webp$/);

    const file = await as(null).get(url);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/webp');
    expect(file.headers['cache-control']).toContain('immutable');
    const meta = await sharp(file.rawPayload).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 384, height: 384 });
    expect(meta.exif).toBeUndefined();
    expect(file.rawPayload.includes(Buffer.from('SECRET-LOCATION'))).toBe(false);

    expect((await as(null).get(`/v1/users/${user.username}`)).json<Profile>().avatarUrl).toBe(url);
  });

  it('replaces and removes images, deleting old files', async () => {
    const user = await signup(ctx().app);
    const first = (await as(user).put('/v1/me/banner', await jpeg(1600, 600), 'image/jpeg')).json<{
      url: string;
    }>().url;
    const second = (await as(user).put('/v1/me/banner', await jpeg(1600, 600), 'image/jpeg')).json<{
      url: string;
    }>().url;
    expect(second).not.toBe(first);
    expect((await as(null).get(first)).statusCode).toBe(404);
    expect(ctx().storage.objects.has(first.replace('/v1/files/', ''))).toBe(false);

    expect((await as(user).del('/v1/me/banner')).statusCode).toBe(204);
    expect((await as(null).get(second)).statusCode).toBe(404);
    expect((await as(user).get(`/v1/users/${user.username}`)).json<Profile>().bannerUrl).toBeNull();
  });

  it('rejects files that are not acceptable images, whatever their declared type', async () => {
    const user = await signup(ctx().app);
    const upload = (body: Buffer | string, type: string) =>
      as(user).put('/v1/me/avatar', body, type);
    const storedBefore = ctx().storage.objects.size;

    const fake = await upload(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      'image/png',
    );
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error.code).toBe('invalid_image');

    const gif = await sharp({
      create: { width: 100, height: 100, channels: 3, background: '#000' },
    })
      .gif()
      .toBuffer();
    expect((await upload(gif, 'image/jpeg')).json().error.code).toBe('invalid_image');
    expect((await upload(await jpeg(20, 20), 'image/jpeg')).json().error.code).toBe(
      'invalid_image',
    );

    expect((await upload('{}', 'application/json')).statusCode).toBe(400);
    expect((await upload(await jpeg(100, 100), 'image/gif')).statusCode).toBe(415);
    expect((await upload(Buffer.alloc(3 * 1024 * 1024), 'image/jpeg')).statusCode).toBe(413);
    // Nothing was stored for any rejected upload.
    expect(ctx().storage.objects.size).toBe(storedBefore);
  });

  it('allows a profile picture up to 1 MB and a banner up to 2 MB', async () => {
    const user = await signup(ctx().app);
    // Random noise does not compress, so these land between the two limits.
    const noise = (width: number, height: number) =>
      sharp({
        create: {
          width,
          height,
          channels: 3,
          background: '#808080',
          noise: { type: 'gaussian', mean: 128, sigma: 70 },
        },
      })
        .jpeg({ quality: 92 })
        .toBuffer();
    const heavy = await noise(1400, 1400);
    expect(heavy.length).toBeGreaterThan(1024 * 1024);
    expect(heavy.length).toBeLessThan(2 * 1024 * 1024);

    const avatar = await as(user).put('/v1/me/avatar', heavy, 'image/jpeg');
    expect(avatar.statusCode).toBe(413);
    const banner = await as(user).put('/v1/me/banner', heavy, 'image/jpeg');
    expect(banner.statusCode, banner.body).toBe(200);

    const tooHeavy = Buffer.alloc(2 * 1024 * 1024 + 1);
    expect((await as(user).put('/v1/me/banner', tooHeavy, 'image/jpeg')).statusCode).toBe(413);

    const light = await jpeg(900, 900);
    expect(light.length).toBeLessThan(1024 * 1024);
    expect((await as(user).put('/v1/me/avatar', light, 'image/jpeg')).statusCode).toBe(200);
  });

  it('requires a session and an allowed origin', async () => {
    const image = await jpeg(200, 200);
    expect((await as(null).put('/v1/me/avatar', image, 'image/jpeg')).statusCode).toBe(401);
    const user = await signup(ctx().app);
    const crossSite = await ctx().app.inject({
      method: 'PUT',
      url: '/v1/me/avatar',
      headers: {
        cookie: user.cookie,
        origin: 'https://evil.example',
        'content-type': 'image/jpeg',
      },
      payload: image,
    });
    expect(crossSite.statusCode).toBe(403);
  });

  it('serves only files the server issued', async () => {
    expect(
      (await as(null).get('/v1/files/avatars/00000000-0000-4000-8000-000000000000.webp'))
        .statusCode,
    ).toBe(404);
    expect((await as(null).get('/v1/files/avatars/..%2F..%2Fetc.webp')).statusCode).toBe(400);
  });

  it('erases files when the account is purged', async () => {
    const user = await signup(ctx().app);
    const { url } = (await as(user).put('/v1/me/avatar', await jpeg(300, 300), 'image/jpeg')).json<{
      url: string;
    }>();
    await sql(
      `UPDATE users SET status = 'deactivated', deletion_requested_at = now() - interval '31 days' WHERE id = $1`,
      [user.id],
    );
    await ctx().app.services.users.purgeDueAccounts();
    expect(ctx().storage.objects.has(url.replace('/v1/files/', ''))).toBe(false);
  });
});
