import type { TestContext } from './app';

let counter = 0;
const unique = (prefix: string) => `${prefix}-${++counter}-${process.pid}`;

/**
 * Synthetic catalog works, one per call, so a test never shares counters or
 * rows with another (the fixture catalog is shared by every test in a file).
 */
export function worksFor(ctx: () => TestContext) {
  const query = async <R extends Record<string, unknown>>(text: string, params: unknown[]) =>
    (await ctx().database.pool.query<R>(text, params)).rows;

  async function film(
    options: { releaseYear?: number; title?: string; runtime?: number } = {},
  ): Promise<string> {
    const slug = unique('film');
    const [row] = await query<{ id: string }>(
      `INSERT INTO media (kind, slug, title, release_year, release_date, runtime_minutes)
       VALUES ('film', $1, $2, $3::int, make_date($3::int, 6, 1), $4::int) RETURNING id`,
      [slug, options.title ?? `Film ${slug}`, options.releaseYear ?? 2000, options.runtime ?? null],
    );
    return row!.id;
  }

  /** Tags a work with genres or formats by slug (`drama`, `anime`, `documentary`…). */
  async function tag(mediaId: string, ...slugs: string[]): Promise<void> {
    await query(
      `INSERT INTO media_genres (media_id, genre_id, source)
       SELECT $1::uuid, id, 'test' FROM genres WHERE slug = ANY($2::text[])`,
      [mediaId, slugs],
    );
  }

  /** Credits a person on a work (`director`, `creator`, `cast`, `artist`…); `position` is the billing order. */
  async function credit(
    mediaId: string,
    personId: string,
    role: string,
    position = 0,
  ): Promise<void> {
    await query(
      `INSERT INTO media_credits (media_id, person_id, role, position, source)
       VALUES ($1, $2, $3, $4, 'test')`,
      [mediaId, personId, role, position],
    );
  }

  async function person(name?: string): Promise<string> {
    const slug = unique('person');
    const [row] = await query<{ id: string }>(
      `INSERT INTO people (kind, name, slug) VALUES ('person', $1, $2) RETURNING id`,
      [name ?? `Person ${slug}`, slug],
    );
    return row!.id;
  }

  /** An album; `durationMs` is the album's own length, `trackMs` the length of each track. */
  async function album(
    tracks = 3,
    options: { durationMs?: number; trackMs?: number; releaseYear?: number } = {},
  ): Promise<{ album: string; tracks: string[] }> {
    const slug = unique('album');
    const [row] = await query<{ id: string }>(
      `INSERT INTO media (kind, slug, title, release_year, duration_ms)
       VALUES ('album', $1, $2, $3::int, $4::int) RETURNING id`,
      [slug, `Album ${slug}`, options.releaseYear ?? 2001, options.durationMs ?? null],
    );
    const trackRows = await query<{ id: string; position: number }>(
      `INSERT INTO media (kind, slug, parent_id, position, title, duration_ms)
       SELECT 'track', $1::text || '-t' || g, $2::uuid, g, 'Track ' || g, $4::int
       FROM generate_series(1, $3::int) g
       RETURNING id, position`,
      [slug, row!.id, tracks, options.trackMs ?? null],
    );
    return {
      album: row!.id,
      tracks: trackRows.sort((a, b) => a.position - b.position).map((track) => track.id),
    };
  }

  /**
   * A series with `sizes[i]` episodes in season i+1. `unaired` future-dates the
   * last N episodes of the last season; `specials` adds a season 0 with that many episodes.
   */
  async function series(
    sizes: number[] = [6, 6],
    options: {
      unaired?: number;
      specials?: number;
      /** The series' usual episode length, and the length of each episode. */
      runtime?: number;
      episodeRuntime?: number;
      releaseYear?: number;
    } = {},
  ) {
    const slug = unique('series');
    const [root] = await query<{ id: string }>(
      `INSERT INTO media (kind, slug, title, release_year, runtime_minutes)
       VALUES ('series', $1, $2, $3::int, $4::int) RETURNING id`,
      [slug, `Series ${slug}`, options.releaseYear ?? 2010, options.runtime ?? null],
    );
    const seasons: string[] = [];
    const episodes: string[][] = [];
    let specials: string[] = [];
    const addSeason = async (position: number, size: number, unaired = 0) => {
      const [season] = await query<{ id: string }>(
        `INSERT INTO media (kind, parent_id, position, title) VALUES ('season', $1, $2, $3) RETURNING id`,
        [root!.id, position, `Season ${position}`],
      );
      const rows = await query<{ id: string; position: number }>(
        `INSERT INTO media (kind, parent_id, position, title, release_date, runtime_minutes)
         SELECT 'episode', $1::uuid, g, 'Episode ' || g,
           CASE WHEN g > $2::int - $3::int THEN current_date + 30 ELSE NULL END, $4::int
         FROM generate_series(1, $2::int) g RETURNING id, position`,
        [season!.id, size, unaired, options.episodeRuntime ?? null],
      );
      return {
        season: season!.id,
        ids: rows.sort((a, b) => a.position - b.position).map((row) => row.id),
      };
    };
    for (const [index, size] of sizes.entries()) {
      const isLast = index === sizes.length - 1;
      const built = await addSeason(index + 1, size, isLast ? (options.unaired ?? 0) : 0);
      seasons.push(built.season);
      episodes.push(built.ids);
    }
    let specialsSeason: string | null = null;
    if (options.specials) {
      const built = await addSeason(0, options.specials);
      specialsSeason = built.season;
      specials = built.ids;
    }
    return { series: root!.id, seasons, episodes, specials, specialsSeason };
  }

  return { film, person, album, series, tag, credit };
}
