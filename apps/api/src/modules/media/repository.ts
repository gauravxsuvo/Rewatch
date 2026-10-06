import {
  AGE_CHOICE_RATINGS,
  type AgeChoice,
  type ContentRating,
  type CreditRole,
  type ExplicitChoice,
  type GenreType,
  type MediaKind,
  type MediaSort,
  type MediaStatus,
  type PersonKind,
  type RelationType,
  type SluggedKind,
} from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';

/**
 * Columns + joins for a media summary; `m` is the row, `p1`/`p2` its parent/grandparent.
 * A track has no cover of its own and shows its album's.
 */
export const SUMMARY_COLUMNS = sql`
  m.id, m.kind, m.title, m.release_date::text AS release_date, m.release_year,
  coalesce(m.poster_url, CASE WHEN m.kind = 'track' THEN p1.poster_url END) AS poster_url,
  m.position, m.explicit, p1.id AS parent_id,
  coalesce(p2.id, p1.id) AS root_id,
  CASE WHEN m.slug IS NOT NULL THEN m.kind WHEN p1.slug IS NOT NULL THEN p1.kind ELSE p2.kind END
    AS address_kind,
  coalesce(m.slug, p1.slug, p2.slug) AS address_slug,
  CASE WHEN m.slug IS NOT NULL THEN ARRAY[]::int[]
       WHEN p1.slug IS NOT NULL THEN ARRAY[m.position]
       ELSE ARRAY[p1.position, m.position] END AS address_path`;

export const SUMMARY_JOINS = sql`
  LEFT JOIN media p1 ON p1.id = m.parent_id
  LEFT JOIN media p2 ON p2.id = p1.parent_id`;

/** Publicly listable: not merged away, not adult. */
export const VISIBLE = sql`m.merged_into_id IS NULL AND NOT m.is_adult`;

/** Sort key for "newest first" (dates, then years, then undated last). */
export const RELEASE_SORT = sql`coalesce(m.release_date, make_date(m.release_year, 1, 1), '0001-01-01'::date)`;

export type SummaryRow = {
  id: string;
  kind: MediaKind;
  title: string;
  release_date: string | null;
  release_year: number | null;
  poster_url: string | null;
  position: number | null;
  /** Lyrics of an album or track (true explicit, false clean, null not known). */
  explicit: boolean | null;
  parent_id: string | null;
  root_id: string | null;
  address_kind: SluggedKind;
  address_slug: string;
  address_path: number[];
};

export type DetailRow = SummaryRow & {
  slug: string | null;
  original_title: string | null;
  overview: string | null;
  tagline: string | null;
  end_date: string | null;
  runtime_minutes: number | null;
  duration_ms: number | null;
  status: MediaStatus | null;
  original_language: string | null;
  content_rating: ContentRating | null;
  countries: string[];
  backdrop_url: string | null;
  disc_number: number | null;
  attributes: Record<string, string | number | boolean>;
  child_count: number;
  child_kind: MediaKind | null;
  is_adult: boolean;
  merged_into_id: string | null;
};

export type BylineCreditRow = {
  media_id: string;
  person_id: string;
  name: string;
  role: CreditRole;
  position: number;
};

export type CreditRow = {
  role: CreditRole;
  character_name: string | null;
  is_primary: boolean;
  position: number;
  person_id: string;
  person_kind: PersonKind;
  person_slug: string;
  person_name: string;
  person_image_url: string | null;
  person_domain: 'music' | 'screen';
};

/** `music` when most of a person's credited works are albums/tracks. */
export const personDomain = (personId: SQL) => sql`(
  SELECT CASE
    WHEN count(*) FILTER (WHERE dm.kind IN ('album', 'track')) >
         count(*) FILTER (WHERE dm.kind NOT IN ('album', 'track'))
    THEN 'music' ELSE 'screen' END
  FROM media_credits dc JOIN media dm ON dm.id = dc.media_id
  WHERE dc.person_id = ${personId})`;

/** What narrows works beyond kind and genre: the original language, the age rating, the lyrics. */
export interface FactsFilter {
  language?: string;
  /** Alternatives: a work with any of these certifications passes. */
  rated?: readonly AgeChoice[];
  explicit?: ExplicitChoice;
}

/**
 * The `AND …` conditions of a facts filter on a media row `m`, or nothing. A work without a
 * rating (or whose lyrics are not known) is left out of the filter that asks for one: the filter
 * says what is known, not what might be.
 */
export function factsFilter(filter: FactsFilter): SQL {
  const parts: SQL[] = [];
  if (filter.language) parts.push(sql`AND m.original_language = ${filter.language}`);
  if (filter.rated && filter.rated.length > 0) {
    const ratings = [...new Set(filter.rated.flatMap((choice) => AGE_CHOICE_RATINGS[choice]))];
    parts.push(
      sql`AND m.content_rating IN (${sql.join(
        ratings.map((rating) => sql`${rating}`),
        sql`, `,
      )})`,
    );
  }
  if (filter.explicit) {
    parts.push(
      filter.explicit === 'yes' ? sql`AND m.explicit IS TRUE` : sql`AND m.explicit IS FALSE`,
    );
  }
  return parts.length > 0 ? sql.join(parts, sql` `) : sql``;
}

async function summaries(db: DbExecutor, rest: SQL): Promise<SummaryRow[]> {
  const result = await db.execute<SummaryRow>(sql`
    SELECT ${SUMMARY_COLUMNS} FROM media m ${SUMMARY_JOINS} ${rest}
  `);
  return result.rows;
}

export const mediaRepository = {
  RELEASE_SORT,

  async findDetail(db: DbExecutor, id: string): Promise<DetailRow | undefined> {
    const result = await db.execute<DetailRow>(sql`
      SELECT ${SUMMARY_COLUMNS},
        m.slug, m.original_title, m.overview, m.tagline, m.end_date::text AS end_date,
        m.runtime_minutes, m.duration_ms, m.status, m.original_language, m.content_rating, m.countries,
        m.backdrop_url, m.disc_number, m.attributes, m.child_count, m.is_adult, m.merged_into_id,
        (SELECT code FROM media_kinds WHERE parent_kind = m.kind) AS child_kind
      FROM media m ${SUMMARY_JOINS}
      WHERE m.id = ${id}
    `);
    return result.rows[0];
  },

  async idBySlug(db: DbExecutor, kind: SluggedKind, slug: string): Promise<string | undefined> {
    const result = await db.execute<{ id: string }>(sql`
      SELECT id FROM media WHERE kind = ${kind} AND slug = ${slug}
    `);
    return result.rows[0]?.id;
  },

  async childIdAt(db: DbExecutor, parentId: string, position: number): Promise<string | undefined> {
    const result = await db.execute<{ id: string }>(sql`
      SELECT id FROM media WHERE parent_id = ${parentId} AND position = ${position}
      ORDER BY coalesce(disc_number, 1) LIMIT 1
    `);
    return result.rows[0]?.id;
  },

  async summariesByIds(db: DbExecutor, ids: string[]): Promise<SummaryRow[]> {
    if (ids.length === 0) return [];
    return summaries(db, sql`WHERE m.id = ANY(${sql.param(ids)}::uuid[])`);
  },

  /** Children in disc/position order, keyset-paginated. */
  async children(
    db: DbExecutor,
    parentId: string,
    after: { disc: number; position: number } | null,
    limit: number,
  ): Promise<Array<SummaryRow & { disc: number }>> {
    const result = await db.execute<SummaryRow & { disc: number }>(sql`
      SELECT ${SUMMARY_COLUMNS}, coalesce(m.disc_number, 1) AS disc
      FROM media m ${SUMMARY_JOINS}
      WHERE m.parent_id = ${parentId}
        ${after ? sql`AND (coalesce(m.disc_number, 1), m.position) > (${after.disc}, ${after.position})` : sql``}
      ORDER BY coalesce(m.disc_number, 1), m.position
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** The previous and next child of the same parent. */
  async siblings(
    db: DbExecutor,
    row: Pick<DetailRow, 'parent_id' | 'disc_number' | 'position'>,
  ): Promise<{ previous: SummaryRow | null; next: SummaryRow | null }> {
    if (!row.parent_id || row.position === null) return { previous: null, next: null };
    const key = sql`(coalesce(m.disc_number, 1), m.position)`;
    const at = sql`(${row.disc_number ?? 1}, ${row.position})`;
    const [previous] = await summaries(
      db,
      sql`WHERE m.parent_id = ${row.parent_id} AND ${key} < ${at} ORDER BY ${key} DESC LIMIT 1`,
    );
    const [next] = await summaries(
      db,
      sql`WHERE m.parent_id = ${row.parent_id} AND ${key} > ${at} ORDER BY ${key} LIMIT 1`,
    );
    return { previous: previous ?? null, next: next ?? null };
  },

  async genres(
    db: DbExecutor,
    mediaId: string,
  ): Promise<Array<{ slug: string; name: string; type: GenreType }>> {
    const result = await db.execute<{ slug: string; name: string; type: GenreType }>(sql`
      SELECT g.slug, g.name, g.type
      FROM media_genres mg JOIN genres g ON g.id = mg.genre_id
      WHERE mg.media_id = ${mediaId}
      ORDER BY (g.type = 'genre'), mg.weight DESC, g.id
    `);
    return result.rows;
  },

  /** Kind and formats of visible works (for validating references to them). */
  async classify(
    db: DbExecutor,
    ids: string[],
  ): Promise<Array<{ id: string; kind: MediaKind; formats: string[] }>> {
    if (ids.length === 0) return [];
    const result = await db.execute<{ id: string; kind: MediaKind; formats: string[] }>(sql`
      SELECT m.id, m.kind,
        coalesce(array_agg(g.slug) FILTER (WHERE g.type = 'format'), '{}') AS formats
      FROM media m
      LEFT JOIN media_genres mg ON mg.media_id = m.id
      LEFT JOIN genres g ON g.id = mg.genre_id
      WHERE m.id = ANY(${sql.param(ids)}::uuid[]) AND ${VISIBLE}
      GROUP BY m.id
    `);
    return result.rows;
  },

  /** The original languages top-level works have, the most common first. */
  async languageList(
    db: DbExecutor,
    kind: SluggedKind | undefined,
  ): Promise<Array<{ code: string; count: number }>> {
    const kinds = kind ? sql`m.kind = ${kind}` : sql`m.kind IN ('film', 'series', 'album')`;
    const result = await db.execute<{ code: string; count: number }>(sql`
      SELECT m.original_language AS code, count(*)::int AS count
      FROM media m
      WHERE m.parent_id IS NULL AND ${VISIBLE} AND m.original_language IS NOT NULL AND ${kinds}
      GROUP BY m.original_language
      ORDER BY count DESC, code
      LIMIT 60
    `);
    return result.rows;
  },

  /** The curated genre vocabulary, optionally only what applies to a kind. */
  async genreList(
    db: DbExecutor,
    kind: SluggedKind | undefined,
  ): Promise<Array<{ slug: string; name: string; type: GenreType; applies_to: MediaKind[] }>> {
    const result = await db.execute<{
      slug: string;
      name: string;
      type: GenreType;
      applies_to: MediaKind[];
    }>(sql`
      SELECT slug, name, type, applies_to FROM genres
      WHERE type IN ('genre', 'format')
        ${kind ? sql`AND (cardinality(applies_to) = 0 OR ${kind} = ANY(applies_to))` : sql``}
      ORDER BY (type = 'genre'), name
    `);
    return result.rows;
  },

  async externalIds(
    db: DbExecutor,
    owner: { mediaId: string } | { personId: string },
  ): Promise<Array<{ namespace: string; external_id: string }>> {
    const condition =
      'mediaId' in owner ? sql`media_id = ${owner.mediaId}` : sql`person_id = ${owner.personId}`;
    const result = await db.execute<{ namespace: string; external_id: string }>(sql`
      SELECT namespace, external_id FROM external_ids WHERE ${condition} ORDER BY namespace
    `);
    return result.rows;
  },

  /**
   * Credits with the people behind them; the same person/role/character from
   * several sources is returned once.
   */
  async credits(db: DbExecutor, mediaId: string, perRole: number): Promise<CreditRow[]> {
    const result = await db.execute<CreditRow>(sql`
      SELECT c.role, c.character_name, c.is_primary, c.position,
        pe.id AS person_id, pe.kind AS person_kind, pe.slug AS person_slug,
        pe.name AS person_name, pe.image_url AS person_image_url,
        ${personDomain(sql`pe.id`)} AS person_domain
      FROM (
        SELECT *, row_number() OVER (PARTITION BY role ORDER BY position, person_id) AS n
        FROM (
          SELECT DISTINCT ON (c.role, coalesce(p.merged_into_id, p.id), coalesce(c.character_name, ''))
            c.role, c.character_name, c.is_primary, c.position,
            coalesce(p.merged_into_id, p.id) AS person_id
          FROM media_credits c JOIN people p ON p.id = c.person_id
          WHERE c.media_id = ${mediaId}
          ORDER BY c.role, coalesce(p.merged_into_id, p.id), coalesce(c.character_name, ''), c.position
        ) AS deduped
      ) AS c
      JOIN people pe ON pe.id = c.person_id
      WHERE c.n <= ${perRole}
      ORDER BY c.role, c.position, pe.name
    `);
    return result.rows;
  },

  /** Primary names for bylines: artists, creators and directors of these media. */
  async bylineCredits(db: DbExecutor, mediaIds: string[]): Promise<BylineCreditRow[]> {
    if (mediaIds.length === 0) return [];
    const result = await db.execute<BylineCreditRow>(sql`
      SELECT c.media_id, pe.id AS person_id, pe.name, c.role, c.position
      FROM media_credits c JOIN people pe ON pe.id = coalesce(
        (SELECT merged_into_id FROM people WHERE id = c.person_id), c.person_id)
      WHERE c.media_id = ANY(${sql.param(mediaIds)}::uuid[])
        AND (c.role IN ('director', 'creator') OR (c.role = 'artist' AND c.is_primary))
      ORDER BY c.media_id, c.position
    `);
    return result.rows;
  },

  async relations(
    db: DbExecutor,
    mediaId: string,
  ): Promise<
    Array<SummaryRow & { relation_type: RelationType; direction: 'outgoing' | 'incoming' }>
  > {
    const result = await db.execute<
      SummaryRow & { relation_type: RelationType; direction: 'outgoing' | 'incoming' }
    >(sql`
      SELECT ${SUMMARY_COLUMNS}, r.type AS relation_type, r.direction
      FROM (
        SELECT DISTINCT ON (to_media_id, type) to_media_id AS other_id, type, 'outgoing' AS direction, position
        FROM media_relations WHERE from_media_id = ${mediaId}
        UNION ALL
        SELECT DISTINCT ON (from_media_id, type) from_media_id, type, 'incoming', position
        FROM media_relations WHERE to_media_id = ${mediaId}
      ) AS r
      JOIN media m ON m.id = r.other_id
      ${SUMMARY_JOINS}
      WHERE ${VISIBLE}
      ORDER BY r.direction DESC, r.type, r.position NULLS LAST, ${RELEASE_SORT}
    `);
    return result.rows;
  },

  /**
   * Top-level works in the order asked for, keyset-paginated: `newest` by release date,
   * `popular` by engagement score, `rating` by the Bayesian average (works with three or
   * more ratings only). Each returns the key the next page continues from.
   */
  async catalogPage(
    db: DbExecutor,
    filter: {
      kind?: SluggedKind;
      genre?: string;
      decade?: number;
      sort: MediaSort;
    } & FactsFilter,
    after: { key: string | number; id: string } | null,
    limit: number,
  ): Promise<Array<SummaryRow & { sort_key: string | number }>> {
    const kinds = filter.kind
      ? sql`m.kind = ${filter.kind}`
      : sql`m.kind IN ('film', 'series', 'album')`;
    const genre = filter.genre
      ? sql`AND EXISTS (SELECT 1 FROM media_genres mg JOIN genres g ON g.id = mg.genre_id WHERE mg.media_id = m.id AND g.slug = ${filter.genre})`
      : sql``;
    const facts = factsFilter(filter);
    const decade =
      filter.decade !== undefined
        ? sql`AND ${RELEASE_SORT} >= make_date(${filter.decade}, 1, 1)
              AND ${RELEASE_SORT} < make_date(${filter.decade + 10}, 1, 1)`
        : sql``;

    if (filter.sort === 'newest') {
      const result = await db.execute<SummaryRow & { sort_key: string }>(sql`
        SELECT ${SUMMARY_COLUMNS}, ${RELEASE_SORT}::text AS sort_key
        FROM media m ${SUMMARY_JOINS}
        WHERE ${VISIBLE} AND ${kinds} AND m.parent_id IS NULL ${genre} ${decade} ${facts}
          ${after ? sql`AND (${RELEASE_SORT}, m.id) < (${after.key}::date, ${after.id}::uuid)` : sql``}
        ORDER BY ${RELEASE_SORT} DESC NULLS LAST, m.id DESC NULLS LAST
        LIMIT ${limit + 1}
      `);
      return result.rows;
    }

    // Engagement orders read the scores (written hourly); every top-level work has a row.
    const column = filter.sort === 'popular' ? sql`st.popularity_score` : sql`st.acclaim_score`;
    const rated = filter.sort === 'rating' ? sql`AND st.rating_count >= 3` : sql``;
    const result = await db.execute<SummaryRow & { sort_key: number }>(sql`
      SELECT ${SUMMARY_COLUMNS}, ${column} AS sort_key
      FROM media_stats st
      JOIN media m ON m.id = st.media_id ${SUMMARY_JOINS}
      WHERE ${VISIBLE} AND ${kinds} AND m.parent_id IS NULL ${rated} ${genre} ${decade} ${facts}
        ${after ? sql`AND (${column}, m.id) < (${after.key}, ${after.id}::uuid)` : sql``}
      ORDER BY ${column} DESC NULLS LAST, m.id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },
};
