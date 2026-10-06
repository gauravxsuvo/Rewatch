import type {
  LanguageList,
  MediaDetail,
  MediaSummary,
  Page,
  SearchResult,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { clientFor, sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const sql = sqlFor(ctx);
const works = worksFor(ctx);

let counter = 0;
const word = (prefix = 'zq') => `${prefix}${++counter}x${process.pid % 1000}`;
/** A language code no other test uses (three letters, from the counter), so a filter finds only what a test made. */
const language = () => {
  const n = ++counter;
  return `q${String.fromCharCode(97 + (n % 26))}${String.fromCharCode(97 + (Math.floor(n / 26) % 26))}`;
};

interface Facts {
  language?: string;
  rating?: string;
  explicit?: boolean | null;
}

/** A film with the given facts. */
async function film(title: string, facts: Facts = {}, year = 2000): Promise<string> {
  const id = await works.film({ title, releaseYear: year });
  await sql(
    `UPDATE media SET original_language = $2, content_rating = $3, explicit = $4 WHERE id = $1`,
    [id, facts.language ?? null, facts.rating ?? null, facts.explicit ?? null],
  );
  return id;
}

async function series(title: string, facts: Facts): Promise<string> {
  const made = await works.series([1]);
  await sql(
    `UPDATE media SET title = $2, release_year = 2000, release_date = make_date(2000, 6, 1),
            original_language = $3, content_rating = $4 WHERE id = $1`,
    [made.series, title, facts.language ?? null, facts.rating ?? null],
  );
  return made.series;
}

async function album(
  title: string,
  facts: Facts,
  tracks = 0,
): Promise<{ id: string; tracks: string[] }> {
  const made = await works.album(tracks);
  await sql(`UPDATE media SET title = $2, original_language = $3, explicit = $4 WHERE id = $1`, [
    made.album,
    title,
    facts.language ?? null,
    facts.explicit ?? null,
  ]);
  return { id: made.album, tracks: made.tracks };
}

const browse = async (query: string) => {
  const res = await as(null).get(`/v1/media?${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Page<MediaSummary>>();
};
const ids = (page: Page<MediaSummary>) => page.items.map((item) => item.id);

describe('browsing by language', () => {
  it('shows the works of one original language, and only those', async () => {
    const ja = language();
    const fr = language();
    const a = await film('Un', { language: ja });
    const b = await film('Deux', { language: ja });
    await film('Trois', { language: fr });
    await film('Quatre');
    expect(new Set(ids(await browse(`language=${ja}`)))).toEqual(new Set([a, b]));
    expect(ids(await browse(`language=${language()}`))).toEqual([]);
  });

  it('refuses something that is not a language code', async () => {
    for (const bad of ['english', 'E', '1a', 'e-n', '']) {
      const res = await as(null).get(`/v1/media?language=${encodeURIComponent(bad)}`);
      expect(res.statusCode, bad).toBe(400);
    }
  });

  it('lists the languages works have, the most common first, counting top-level works only', async () => {
    const popular = language();
    const rare = language();
    for (let index = 0; index < 3; index++) await film(`L ${index}`, { language: popular });
    await film('Rare', { language: rare });
    const adult = await film('Adult', { language: rare });
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [adult]);
    // A track in the language is not a work to browse.
    const made = await album('Songs', { language: rare }, 2);
    await sql(`UPDATE media SET original_language = $2 WHERE id = ANY($1::uuid[])`, [
      made.tracks,
      rare,
    ]);

    const res = await as(null).get('/v1/languages');
    expect(res.statusCode, res.body).toBe(200);
    const list = res.json<LanguageList>().items;
    const count = (code: string) => list.find((item) => item.code === code)?.count;
    expect(count(popular)).toBe(3);
    // The rare language: the film and the album, not the adult work and not the tracks.
    expect(count(rare)).toBe(2);
    expect(list.findIndex((item) => item.code === popular)).toBeLessThan(
      list.findIndex((item) => item.code === rare),
    );

    const films = (await as(null).get('/v1/languages?kind=film')).json<LanguageList>().items;
    expect(films.find((item) => item.code === rare)?.count).toBe(1);
  });
});

describe('browsing by age rating', () => {
  it('treats the film and television scales as one: R holds R and TV-MA', async () => {
    const lang = language();
    const r = await film('R film', { language: lang, rating: 'R' });
    const ma = await series('MA series', { language: lang, rating: 'TV-MA' });
    const pg13 = await film('PG-13 film', { language: lang, rating: 'PG-13' });
    const tv14 = await series('14 series', { language: lang, rating: 'TV-14' });
    const pg = await film('PG film', { language: lang, rating: 'PG' });
    const tvpg = await series('TV-PG series', { language: lang, rating: 'TV-PG' });
    const g = await film('G film', { language: lang, rating: 'G' });
    const tvy = await series('Y series', { language: lang, rating: 'TV-Y' });
    const nc17 = await film('NC-17 film', { language: lang, rating: 'NC-17' });
    await film('Unrated', { language: lang });

    const of = async (rated: string) =>
      new Set(ids(await browse(`language=${lang}&rated=${rated}`)));
    expect(await of('r')).toEqual(new Set([r, ma]));
    expect(await of('pg13')).toEqual(new Set([pg13, tv14]));
    expect(await of('pg')).toEqual(new Set([pg, tvpg]));
    expect(await of('g')).toEqual(new Set([g, tvy]));
    expect(await of('nc17')).toEqual(new Set([nc17]));
  });

  it('takes several choices as alternatives, and leaves out what has no rating', async () => {
    const lang = language();
    const g = await film('G film', { language: lang, rating: 'G' });
    const pg = await film('PG film', { language: lang, rating: 'PG' });
    const pg13 = await film('PG-13 film', { language: lang, rating: 'PG-13' });
    await film('R film', { language: lang, rating: 'R' });
    await film('Unrated', { language: lang });
    const family = await browse(`language=${lang}&rated=g,pg,pg13`);
    expect(new Set(ids(family))).toEqual(new Set([g, pg, pg13]));
    // The same choice twice is one choice.
    expect(new Set(ids(await browse(`language=${lang}&rated=g,g`)))).toEqual(new Set([g]));
  });

  it('refuses an age choice that does not exist, or none at all', async () => {
    for (const bad of ['x', 'r,x', 'PG-13', ',', '']) {
      const res = await as(null).get(`/v1/media?rated=${encodeURIComponent(bad)}`);
      expect(res.statusCode, bad).toBe(400);
    }
  });

  it('shows the certification on a work, and null where there is none', async () => {
    const rated = await film(word(), { rating: 'PG-13' });
    const unrated = await film(word());
    const get = async (id: string) =>
      (await as(null).get(`/v1/media/${id}`)).json<MediaDetail>().contentRating;
    expect(await get(rated)).toBe('PG-13');
    expect(await get(unrated)).toBeNull();
  });

  it('only accepts certifications the catalog keeps', async () => {
    await expect(
      sql(`UPDATE media SET content_rating = 'XXX' WHERE id = $1`, [await film(word())]),
    ).rejects.toThrow();
  });
});

describe('browsing by lyrics', () => {
  it('finds explicit albums, and albums known to be clean; unknown ones are in neither', async () => {
    const lang = language();
    const explicit = await album('Loud', { language: lang, explicit: true });
    const clean = await album('Quiet', { language: lang, explicit: false });
    const unknown = await album('Unmarked', { language: lang });
    expect(ids(await browse(`kind=album&language=${lang}&explicit=yes`))).toEqual([explicit.id]);
    expect(ids(await browse(`kind=album&language=${lang}&explicit=no`))).toEqual([clean.id]);
    expect(new Set(ids(await browse(`kind=album&language=${lang}`)))).toEqual(
      new Set([explicit.id, clean.id, unknown.id]),
    );
  });

  it('says on a summary whether an album or song is explicit, and says nothing of films', async () => {
    const lang = language();
    const marked = await album('Marked', { language: lang, explicit: true }, 2);
    await sql(`UPDATE media SET explicit = (position = 1) WHERE parent_id = $1`, [marked.id]);
    const unmarked = await album('Unmarked', { language: lang });
    const f = await film(word(), { language: lang });

    const page = await browse(`language=${lang}`);
    const summary = (id: string) => page.items.find((item) => item.id === id)!;
    expect(summary(marked.id).explicit).toBe(true);
    expect(summary(unmarked.id).explicit).toBeNull();
    expect('explicit' in summary(f)).toBe(false);

    const tracks = (await as(null).get(`/v1/media/${marked.id}/children`)).json<
      Page<MediaSummary>
    >();
    expect(tracks.items.map((track) => track.explicit)).toEqual([true, false]);
  });

  it('refuses a lyrics choice that does not exist', async () => {
    expect((await as(null).get('/v1/media?explicit=maybe')).statusCode).toBe(400);
  });
});

describe('searching with the same filters', () => {
  it('narrows the works found by rating and language', async () => {
    const w = word('srch');
    const lang = language();
    const r = await film(`${w} Alpha`, { rating: 'R', language: lang });
    await film(`${w} Beta`, { rating: 'PG', language: lang });
    await film(`${w} Gamma`, { rating: 'R' });
    await film(`${w} Delta`);
    const page = (await as(null).get(`/v1/search/works?q=${w}&rated=r&language=${lang}`)).json<
      Page<MediaSummary>
    >();
    expect(ids(page)).toEqual([r]);
    const wide = (await as(null).get(`/v1/search/works?q=${w}&rated=r`)).json<Page<MediaSummary>>();
    expect(wide.items).toHaveLength(2);
    const none = (await as(null).get(`/v1/search/works?q=${w}&rated=nc17`)).json<
      Page<MediaSummary>
    >();
    expect(none.items).toEqual([]);
  });

  it('narrows songs by whether they are explicit', async () => {
    const w = word('song');
    const made = await works.album(2);
    await sql(
      `UPDATE media SET title = $2 || ' ' || position, explicit = (position = 1) WHERE parent_id = $1`,
      [made.album, w],
    );
    const songs = async (query: string) =>
      (await as(null).get(`/v1/search/songs?q=${w}${query}`)).json<Page<MediaSummary>>();
    expect((await songs('')).items).toHaveLength(2);
    expect((await songs('&explicit=yes')).items.map((song) => song.title)).toEqual([`${w} 1`]);
    expect((await songs('&explicit=no')).items.map((song) => song.title)).toEqual([`${w} 2`]);
  });

  it('applies to works and songs in the grouped search, and the pickers', async () => {
    const w = word('grp');
    const lang = language();
    const keep = await film(`${w} One`, { language: lang });
    await film(`${w} Two`);
    const grouped = (await as(null).get(`/v1/search?q=${w}&language=${lang}`)).json<SearchResult>();
    expect(grouped.works.map((work) => work.id)).toEqual([keep]);
    const picker = (await as(null).get(`/v1/media?q=${w}&language=${lang}`)).json<
      Page<MediaSummary>
    >();
    expect(ids(picker)).toEqual([keep]);
  });
});
