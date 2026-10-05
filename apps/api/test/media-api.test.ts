import type {
  CreditGroups,
  MediaDetail,
  MediaSummary,
  Page,
  PersonCreditPage,
  PersonDetail,
} from '@rewatch/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { mediaId, seedCatalog } from './support/catalog';
import { worksFor } from './support/works';

const ctx = useTestApp();

beforeAll(async () => {
  await seedCatalog(ctx);
});

const get = async <T>(url: string, status = 200): Promise<T> => {
  const res = await ctx().app.inject({ url });
  expect(res.statusCode, res.body).toBe(status);
  return res.json<T>();
};
const sql = (text: string, params: unknown[] = []) => ctx().database.pool.query(text, params);

describe('GET /v1/media/by-slug', () => {
  it('returns a film with genres, byline, links and no internal fields', async () => {
    const film = await get<MediaDetail>('/v1/media/by-slug/film/arrival');
    expect(film).toMatchObject({
      kind: 'film',
      title: 'Arrival',
      releaseDate: '2016-11-11',
      releaseYear: 2016,
      runtimeMinutes: 116,
      byline: 'Denis Villeneuve',
      address: { kind: 'film', slug: 'arrival', path: [] },
      ancestors: [],
      childKind: null,
      previous: null,
      next: null,
    });
    expect(film.genres.map((g) => g.slug)).toEqual(['science-fiction', 'drama', 'mystery']);
    expect(film.externalLinks.map((l) => l.url)).toEqual([
      'https://www.imdb.com/title/tt2543164/',
      'https://www.themoviedb.org/movie/329865',
    ]);
    expect(film).not.toHaveProperty('searchVector');
    expect(film).not.toHaveProperty('isAdult');
  });

  it('puts formats (anime) before genres', async () => {
    const film = await get<MediaDetail>('/v1/media/by-slug/film/spirited-away');
    expect(film.genres.slice(0, 2).map((g) => [g.slug, g.type])).toEqual([
      ['anime', 'format'],
      ['animation', 'format'],
    ]);
    expect(film.originalTitle).toBe('千と千尋の神隠し');
  });

  it('addresses seasons and episodes under a series', async () => {
    const season = await get<MediaDetail>('/v1/media/by-slug/series/severance?season=2');
    expect(season).toMatchObject({
      kind: 'season',
      title: 'Season 2',
      childKind: 'episode',
      childCount: 10,
      byline: 'Dan Erickson', // inherited from the series' creator
      address: { kind: 'series', slug: 'severance', path: [2] },
    });
    expect(season.ancestors.map((a) => a.title)).toEqual(['Severance']);
    expect(season.previous?.title).toBe('Season 1');
    expect(season.next).toBeNull();

    const episode = await get<MediaDetail>('/v1/media/by-slug/series/severance?season=1&episode=4');
    expect(episode).toMatchObject({
      kind: 'episode',
      title: 'The You You Are',
      position: 4,
      address: { kind: 'series', slug: 'severance', path: [1, 4] },
    });
    expect(episode.ancestors.map((a) => [a.kind, a.title])).toEqual([
      ['series', 'Severance'],
      ['season', 'Season 1'],
    ]);
    expect(episode.previous?.title).toBe('In Perpetuity');
    expect(episode.next?.title).toBe('The Grim Barbarity of Optics and Design');
  });

  it('gives tracks their own address and the album as ancestor', async () => {
    const track = await get<MediaDetail>('/v1/media/by-slug/track/reckoner');
    expect(track).toMatchObject({
      kind: 'track',
      position: 7,
      byline: 'Radiohead',
      address: { kind: 'track', slug: 'reckoner', path: [] },
    });
    expect(track.ancestors.map((a) => a.title)).toEqual(['In Rainbows']);
  });

  it('404s for unknown slugs and positions, 400 for seasons of a film', async () => {
    await get('/v1/media/by-slug/film/no-such-film', 404);
    await get('/v1/media/by-slug/series/severance?season=9', 404);
    await get('/v1/media/by-slug/series/severance?season=1&episode=99', 404);
    await get('/v1/media/by-slug/film/arrival?season=1', 400);
    await get('/v1/media/by-slug/series/severance?episode=1', 400);
    await get('/v1/media/by-slug/season/severance', 400);
    await get('/v1/media/by-slug/film/Not%20A%20Slug', 400);
  });
});

describe('GET /v1/media/:id', () => {
  it('follows merge redirects and hides adult works', async () => {
    const dune = await mediaId(ctx, 'film', 'dune');
    const { rows } = await sql(
      `INSERT INTO media (kind, title, slug, merged_into_id) VALUES ('film', 'Dune (duplicate)', 'dune-duplicate', $1) RETURNING id`,
      [dune],
    );
    expect((await get<MediaDetail>(`/v1/media/${rows[0].id}`)).id).toBe(dune);

    const { rows: adult } = await sql(
      `INSERT INTO media (kind, title, slug, is_adult) VALUES ('film', 'Hidden', 'hidden-adult', true) RETURNING id`,
    );
    await get(`/v1/media/${adult[0].id}`, 404);
    await get('/v1/media/by-slug/film/hidden-adult', 404);
  });

  it('validates ids', async () => {
    await get('/v1/media/not-a-uuid', 400);
    await get('/v1/media/0190a000-0000-7000-8000-000000000000', 404);
  });
});

describe('GET /v1/media/:id/children', () => {
  it('pages through episodes in order with a cursor', async () => {
    const series = await mediaId(ctx, 'series', 'cowboy-bebop');
    const seasons = await get<Page<MediaSummary>>(`/v1/media/${series}/children`);
    expect(seasons.items.map((s) => s.title)).toEqual(['Season 1']);

    const seasonId = seasons.items[0]!.id;
    const titles: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Page<MediaSummary> = await get(
        `/v1/media/${seasonId}/children?limit=10${cursor ? `&cursor=${cursor}` : ''}`,
      );
      titles.push(...page.items.map((e) => e.title));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(titles).toHaveLength(26);
    expect(titles[0]).toBe('Asteroid Blues');
    expect(titles[25]).toBe('The Real Folk Blues (Part 2)');
  });

  it('lists tracks with addresses and rejects tampered cursors', async () => {
    const album = await mediaId(ctx, 'album', 'blonde');
    const tracks = await get<Page<MediaSummary>>(`/v1/media/${album}/children?limit=100`);
    expect(tracks.items).toHaveLength(17);
    expect(tracks.items[4]).toMatchObject({
      title: 'Solo',
      position: 5,
      address: { slug: 'solo' },
    });
    expect(tracks.items[9]).toMatchObject({
      title: 'Solo (Reprise)',
      address: { slug: 'solo-reprise' },
    });
    await get(`/v1/media/${album}/children?cursor=bm90LWpzb24`, 400);
    await get(`/v1/media/${album}/children?limit=1000`, 400);
  });

  it('shows a track with its album cover when it has none of its own', async () => {
    const { album, tracks } = await worksFor(ctx).album(2);
    await sql('UPDATE media SET poster_url = $2 WHERE id = $1', [
      album,
      'https://art.example/a.jpg',
    ]);

    const children = await get<Page<MediaSummary>>(`/v1/media/${album}/children`);
    expect(children.items.map((track) => track.posterUrl)).toEqual(
      Array(2).fill('https://art.example/a.jpg'),
    );
    const track = await get<MediaDetail>(`/v1/media/${tracks[0]}`);
    expect(track.posterUrl).toBe('https://art.example/a.jpg');

    // A cover of its own wins.
    await sql('UPDATE media SET poster_url = $2 WHERE id = $1', [
      tracks[0],
      'https://art.example/t.jpg',
    ]);
    expect((await get<MediaDetail>(`/v1/media/${tracks[0]}`)).posterUrl).toBe(
      'https://art.example/t.jpg',
    );
  });
});

describe('GET /v1/media/:id/credits', () => {
  it('groups credits by role in billing order', async () => {
    const id = await mediaId(ctx, 'film', 'blade-runner-2049');
    const { groups } = await get<CreditGroups>(`/v1/media/${id}/credits`);
    expect(groups.map((g) => g.role)).toEqual(['director', 'cast', 'composer', 'cinematographer']);
    const cast = groups.find((g) => g.role === 'cast')!;
    expect(cast.credits.map((c) => [c.person.name, c.characterName])).toEqual([
      ['Ryan Gosling', 'K'],
      ['Harrison Ford', 'Rick Deckard'],
      ['Ana de Armas', 'Joi'],
    ]);
    // Hans Zimmer has more album/track credits than screen credits.
    const composer = groups.find((g) => g.role === 'composer')!;
    expect(composer.credits[0]!.person).toMatchObject({ name: 'Hans Zimmer', domain: 'music' });
    expect(cast.credits[0]!.person.domain).toBe('screen');
  });
});

describe('GET /v1/media/:id/related', () => {
  it('lists relations in both directions', async () => {
    const dune = await get<{
      items: Array<{ type: string; direction: string; media: MediaSummary }>;
    }>(`/v1/media/${await mediaId(ctx, 'film', 'dune')}/related`);
    expect(dune.items.map((r) => [r.type, r.direction, r.media.title])).toEqual([
      ['sequel_of', 'incoming', 'Dune: Part Two'],
    ]);
    const interstellar = await get<{
      items: Array<{ type: string; direction: string; media: MediaSummary }>;
    }>(`/v1/media/${await mediaId(ctx, 'film', 'interstellar')}/related`);
    expect(interstellar.items[0]).toMatchObject({
      type: 'soundtrack_of',
      direction: 'incoming',
      media: { kind: 'album', byline: 'Hans Zimmer' },
    });
  });
});

describe('GET /v1/media (catalog)', () => {
  it('browses a kind newest first with stable cursor pagination', async () => {
    const seen: MediaSummary[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<MediaSummary> = await get(
        `/v1/media?kind=film&limit=5${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(12);
    expect(new Set(seen.map((m) => m.id)).size).toBe(12);
    expect(seen[0]!.title).toBe('Dune: Part Two');
    expect(seen.at(-1)!.title).toBe('Princess Mononoke');
    const years = seen.map((m) => m.releaseYear!);
    expect(years).toEqual([...years].sort((a, b) => b - a));
  });

  it('filters by genre/format and excludes children and merged works', async () => {
    const anime = await get<Page<MediaSummary>>('/v1/media?genre=anime&limit=50');
    expect(anime.items.map((m) => m.title).sort()).toEqual(
      ['Cowboy Bebop', 'Princess Mononoke', 'Spirited Away', 'Your Name.'].sort(),
    );
    const all = await get<Page<MediaSummary>>('/v1/media?limit=100');
    expect(all.items.every((m) => ['film', 'series', 'album'].includes(m.kind))).toBe(true);
    expect(all.items.some((m) => m.title === 'Dune (duplicate)')).toBe(false);
  });

  it('searches titles by word prefix, accent- and typo-tolerant', async () => {
    const dune = await get<Page<MediaSummary>>('/v1/media?q=dune');
    expect(
      dune.items
        .slice(0, 2)
        .map((m) => m.title)
        .sort(),
    ).toEqual(['Dune', 'Dune: Part Two']);
    expect(dune.nextCursor).toBeNull();

    const prefix = await get<Page<MediaSummary>>('/v1/media?q=blade%20run&kind=film');
    expect(prefix.items[0]?.title).toBe('Blade Runner 2049');

    const typo = await get<Page<MediaSummary>>('/v1/media?q=interstelar&kind=film');
    expect(typo.items[0]?.title).toBe('Interstellar');

    const native = await get<Page<MediaSummary>>('/v1/media?q=%E5%8D%83%E3%81%A8');
    expect(native.items.map((m) => m.title)).toContain('Spirited Away');

    const tracks = await get<Page<MediaSummary>>('/v1/media?q=karma&kind=track');
    expect(tracks.items[0]).toMatchObject({ title: 'Karma Police', byline: 'Radiohead' });

    const nonsense = await get<Page<MediaSummary>>('/v1/media?q=%26%7C!%3A*');
    expect(nonsense.items).toEqual([]);
  });
});

describe('GET /v1/genres', () => {
  it('lists formats first, filtered by kind', async () => {
    const all = await get<{ items: Array<{ slug: string; type: string }> }>('/v1/genres');
    expect(all.items[0]!.type).toBe('format');
    const albums = await get<{ items: Array<{ slug: string }> }>('/v1/genres?kind=album');
    const slugs = albums.items.map((g) => g.slug);
    expect(slugs).toContain('soundtrack');
    expect(slugs).toContain('jazz');
    expect(slugs).not.toContain('anime');
  });
});

describe('people', () => {
  it('returns a person with role counts and domain', async () => {
    const person = await get<PersonDetail>('/v1/people/denis-villeneuve');
    expect(person).toMatchObject({
      name: 'Denis Villeneuve',
      kind: 'person',
      domain: 'screen',
      bornOn: '1967-10-03',
      country: 'CA',
      roles: [{ role: 'director', count: 4 }],
    });
    const band = await get<PersonDetail>('/v1/people/radiohead');
    expect(band).toMatchObject({ kind: 'group', domain: 'music', formedYear: 1985 });
    expect(band.externalLinks.map((l) => l.label)).toEqual(['MusicBrainz']);
    await get('/v1/people/nobody-at-all', 404);
  });

  it('lists a filmography newest first, paginated', async () => {
    const first = await get<PersonCreditPage>('/v1/people/denis-villeneuve/credits?limit=3');
    expect(first.items.map((c) => c.media.title)).toEqual([
      'Dune: Part Two',
      'Dune',
      'Blade Runner 2049',
    ]);
    const second = await get<PersonCreditPage>(
      `/v1/people/denis-villeneuve/credits?limit=3&cursor=${first.nextCursor}`,
    );
    expect(second.items.map((c) => c.media.title)).toEqual(['Arrival']);
    expect(second.nextCursor).toBeNull();
  });

  it('rolls track credits up into their album and filters by role', async () => {
    const radiohead = await get<PersonCreditPage>('/v1/people/radiohead/credits');
    expect(radiohead.items.map((c) => [c.media.title, c.role])).toEqual([
      ['In Rainbows', 'artist'],
      ['OK Computer', 'artist'],
    ]);
    const zimmer = await get<PersonCreditPage>('/v1/people/hans-zimmer/credits?role=composer');
    expect(zimmer.items.every((c) => c.role === 'composer')).toBe(true);
    expect(zimmer.items.map((c) => c.media.title)).toContain('Interstellar');
    const cast = await get<PersonCreditPage>('/v1/people/tony-leung-chiu-wai/credits');
    expect(cast.items[0]).toMatchObject({ role: 'cast', characterName: 'Chow Mo-wan' });
  });

  it('searches people by name', async () => {
    const result = await get<Page<{ name: string }>>('/v1/people?q=miyaz');
    expect(result.items[0]?.name).toBe('Hayao Miyazaki');
    const accents = await get<Page<{ name: string }>>('/v1/people?q=johann%20johannsson');
    expect(accents.items[0]?.name).toBe('Jóhann Jóhannsson');
  });
});
