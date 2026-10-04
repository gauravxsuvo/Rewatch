import type { SluggedKind } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { SUMMARY_COLUMNS, SUMMARY_JOINS, VISIBLE, type SummaryRow } from '../media/repository';
import { PERSON_COLUMNS, type PersonRowView } from '../people/repository';
import { notBlockedWith, VISIBLE_USER } from '../social/repository';
import { profileVisibleTo, sectionAllows } from '../social/visibility-sql';
import { likePrefix, type SearchTerms } from './query';

/**
 * Every search is two steps: a CTE ranks ids (so the expensive per-row columns of
 * the presentation are computed for one page, never for every match), then the
 * page's rows are read in the same order. Scores add up readable pieces:
 * exact title, starts with, text rank, similarity (typos), a matching year, a
 * little popularity. That way a result's place can be explained (ADR-044).
 */

/** The tsquery as one bound constant, so the GIN indexes can serve it. */
const tsQuery = (terms: SearchTerms) => sql`to_tsquery('simple', ${terms.tsQuery})`;

/** A title the way a person types it: accents and punctuation gone, one space between words. */
const normalised = (column: SQL) =>
  sql`trim(regexp_replace(immutable_unaccent(lower(${column})), '[^[:alnum:]]+', ' ', 'g'))`;

/**
 * Matching is two-step. First words only: every typed word starts a word of the title
 * (the full-text index). When that already finds a page's worth of results, that is
 * the answer; only when it finds few are trigram matches added, so a typo still finds
 * its work. Trigram matching reads far more candidates, which is why it is the fallback.
 * The decision looks at the first `ENOUGH` matches whatever page is asked for, so every
 * page of one search is ranked the same way.
 */
const ENOUGH = 30;

/** The matching condition for a mode: words only, or words or similar spelling. */
const matching = (strict: boolean, vector: SQL, folded: SQL, terms: SearchTerms) =>
  strict
    ? sql`${vector} @@ ${tsQuery(terms)}`
    : sql`(${vector} @@ ${tsQuery(terms)} OR ${folded} % ${terms.needle})`;

/** Words only is enough when at least `ENOUGH` rows match them (`from` is a table with its WHERE). */
async function wordsSuffice(db: DbExecutor, from: SQL): Promise<boolean> {
  const result = await db.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM (SELECT 1 ${from} LIMIT ${ENOUGH}) AS probe`,
  );
  return result.rows[0]!.n >= ENOUGH;
}

/** What searching for works may return unless the caller names a kind. */
const WORK_KINDS = ['film', 'series', 'album', 'track'] as const;

export interface WorkFilter {
  kind?: SluggedKind;
  genre?: string;
}

export interface PageWindow {
  limit: number;
  offset: number;
}

export type MemberRow = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_key: string | null;
  is_private: boolean;
  followers: number;
};

export type ReviewHitRow = {
  id: string;
  user_id: string;
  media_id: string;
  rating: number | null;
  body: string;
  like_count: number;
  published_at: string;
};

export const searchRepository = {
  /** Films, series, albums and tracks whose title (or original title) matches. */
  async works(
    db: DbExecutor,
    terms: SearchTerms,
    filter: WorkFilter,
    window: PageWindow,
  ): Promise<SummaryRow[]> {
    const title = normalised(sql`m.title`);
    const folded = sql`immutable_unaccent(lower(m.title))`;
    const kinds = filter.kind
      ? sql`m.kind = ${filter.kind}`
      : sql`m.kind IN (${sql.join(
          WORK_KINDS.map((kind) => sql`${kind}`),
          sql`, `,
        )})`;
    const genre = filter.genre
      ? sql`AND EXISTS (SELECT 1 FROM media_genres mg JOIN genres g ON g.id = mg.genre_id
          WHERE mg.media_id = m.id AND g.slug = ${filter.genre})`
      : sql``;
    const year = terms.year
      ? sql`+ CASE WHEN m.release_year = ${terms.year} THEN 1.5 ELSE 0 END`
      : sql``;
    const strict = await wordsSuffice(
      db,
      sql`FROM media m WHERE ${VISIBLE} AND ${kinds} ${genre}
            AND m.search_vector @@ ${tsQuery(terms)}`,
    );
    const result = await db.execute<SummaryRow>(sql`
      WITH hits AS (
        SELECT m.id,
          CASE WHEN ${title} = ${terms.fullNeedle} THEN 3.5
               WHEN ${title} = ${terms.needle} THEN 2.5 ELSE 0 END
          + CASE WHEN ${title} LIKE ${likePrefix(terms.needle)} THEN 1.2 ELSE 0 END
          + ts_rank(m.search_vector, ${tsQuery(terms)}) * 2
          + similarity(${folded}, ${terms.needle}) * 2
          ${year}
          + ln(1 + coalesce(st.popularity_score, 0)) / 8
          - CASE WHEN m.kind = 'track' THEN 1.0 ELSE 0 END AS score
        FROM media m
        LEFT JOIN media_stats st ON st.media_id = m.id
        WHERE ${VISIBLE} AND ${kinds} ${genre}
          AND ${matching(strict, sql`m.search_vector`, folded, terms)}
        ORDER BY score DESC, m.id
        LIMIT ${window.limit + 1} OFFSET ${window.offset}
      )
      SELECT ${SUMMARY_COLUMNS}
      FROM hits h JOIN media m ON m.id = h.id ${SUMMARY_JOINS}
      ORDER BY h.score DESC, m.id
    `);
    return result.rows;
  },

  /** People, bands and studios by name. */
  async people(db: DbExecutor, terms: SearchTerms, window: PageWindow): Promise<PersonRowView[]> {
    const name = normalised(sql`p.name`);
    const folded = sql`immutable_unaccent(lower(p.name))`;
    const strict = await wordsSuffice(
      db,
      sql`FROM people p WHERE p.merged_into_id IS NULL AND p.search_vector @@ ${tsQuery(terms)}`,
    );
    const result = await db.execute<PersonRowView>(sql`
      WITH hits AS (
        SELECT p.id,
          CASE WHEN ${name} = ${terms.needle} THEN 3 ELSE 0 END
          + CASE WHEN ${name} LIKE ${likePrefix(terms.needle)} THEN 1.2 ELSE 0 END
          + ts_rank(p.search_vector, ${tsQuery(terms)}) * 2
          + similarity(${folded}, ${terms.needle}) * 2 AS score
        FROM people p
        WHERE p.merged_into_id IS NULL
          AND ${matching(strict, sql`p.search_vector`, folded, terms)}
        ORDER BY score DESC, p.name, p.id
        LIMIT ${window.limit + 1} OFFSET ${window.offset}
      )
      SELECT ${PERSON_COLUMNS}
      FROM hits h JOIN people p ON p.id = h.id
      ORDER BY h.score DESC, p.name, p.id
    `);
    return result.rows;
  },

  /**
   * Members by username or display name. Findable: accounts others can see, nobody
   * who blocked or is blocked by the viewer, nobody who set their profile to
   * *private* (a followers-only or approval-needed profile is found so that people
   * can ask to follow). Ties go to the more followed. Candidates come from the
   * username indexes and the display-name indexes separately (an OR across two tables
   * would read both), then the visibility rules are applied to them.
   */
  async members(
    db: DbExecutor,
    terms: SearchTerms,
    viewerId: string | null,
    window: PageWindow,
  ): Promise<MemberRow[]> {
    const handle = terms.folded.replace(/[^a-z0-9_]/g, '');
    const display = sql`immutable_unaccent(lower(p.display_name))`;

    const nameArms: SQL[] = [sql`${display} LIKE ${likePrefix(terms.folded)}`];
    const nameScores: SQL[] = [
      sql`CASE WHEN ${display} = ${terms.folded} THEN 3.5
               WHEN ${display} LIKE ${likePrefix(terms.folded)} THEN 2 ELSE 0 END`,
    ];
    if (terms.folded.length >= 4) {
      nameArms.push(sql`${display} % ${terms.folded}`);
      nameScores.push(sql`coalesce(similarity(${display}, ${terms.folded}), 0) * 2`);
    }

    const handleArms: SQL[] = [];
    const handleScores: SQL[] = [];
    if (handle.length > 0) {
      handleArms.push(sql`u.username LIKE ${likePrefix(handle)}`);
      handleScores.push(sql`CASE WHEN u.username = ${handle} THEN 4
                                 WHEN u.username LIKE ${likePrefix(handle)} THEN 3 ELSE 0 END`);
      if (handle.length >= 4) {
        handleArms.push(sql`u.username % ${handle}`);
        handleScores.push(sql`similarity(u.username, ${handle}) * 2`);
      }
    }

    const candidates = [
      sql`SELECT p.user_id AS id FROM user_profiles p WHERE ${sql.join(nameArms, sql` OR `)}`,
      ...(handleArms.length > 0
        ? [sql`SELECT u.id FROM users u WHERE ${sql.join(handleArms, sql` OR `)}`]
        : []),
    ];
    const own = viewerId ? sql`OR u.id = ${viewerId}::uuid` : sql``;
    const result = await db.execute<MemberRow>(sql`
      WITH candidates AS (
        ${sql.join(candidates, sql` UNION `)}
      ), hits AS (
        SELECT u.id,
          ${sql.join([...nameScores, ...handleScores], sql` + `)}
            + ln(1 + coalesce(us.followers_count, 0)) / 8 AS score
        FROM candidates c
        JOIN users u ON u.id = c.id
        LEFT JOIN user_profiles p ON p.user_id = u.id
        LEFT JOIN user_settings s ON s.user_id = u.id
        LEFT JOIN user_stats us ON us.user_id = u.id
        WHERE ${VISIBLE_USER} AND ${notBlockedWith(viewerId)}
          AND (coalesce(s.profile_visibility, 'public') <> 'private' ${own})
        ORDER BY score DESC, u.username
        LIMIT ${window.limit + 1} OFFSET ${window.offset}
      )
      SELECT u.id, u.username, p.display_name, p.avatar_key,
        coalesce(s.require_follow_approval, false) AS is_private,
        coalesce(us.followers_count, 0)::int AS followers
      FROM hits h
      JOIN users u ON u.id = h.id
      LEFT JOIN user_profiles p ON p.user_id = u.id
      LEFT JOIN user_settings s ON s.user_id = u.id
      LEFT JOIN user_stats us ON us.user_id = u.id
      ORDER BY h.score DESC, u.username
    `);
    return result.rows;
  },

  /**
   * Public lists with something in them, by title and description. Unlisted and
   * private lists are never searched, nor moderated ones, nor lists of a profile
   * the viewer cannot enter. Returns ids in rank order; the lists service presents them.
   * The matching starts from the lists' own indexes (the CTE is materialised so the
   * planner cannot start from the owners instead).
   */
  async lists(
    db: DbExecutor,
    terms: SearchTerms,
    viewerId: string | null,
    window: PageWindow,
  ): Promise<string[]> {
    const title = normalised(sql`l.title`);
    const folded = sql`immutable_unaccent(lower(l.title))`;
    const strict = await wordsSuffice(
      db,
      sql`FROM lists l WHERE l.visibility = 'public' AND l.moderation_state = 'visible'
            AND l.item_count > 0 AND l.search_vector @@ ${tsQuery(terms)}`,
    );
    const result = await db.execute<{ id: string }>(sql`
      WITH matched AS MATERIALIZED (
        SELECT l.id, l.owner_id,
          CASE WHEN ${title} = ${terms.needle} THEN 3 ELSE 0 END
            + CASE WHEN ${title} LIKE ${likePrefix(terms.needle)} THEN 1.2 ELSE 0 END
            + ts_rank(l.search_vector, ${tsQuery(terms)}) * 2
            + similarity(${folded}, ${terms.needle}) * 2
            + ln(1 + l.like_count + l.save_count) / 8 AS score
        FROM lists l
        WHERE l.visibility = 'public' AND l.moderation_state = 'visible' AND l.item_count > 0
          AND ${matching(strict, sql`l.search_vector`, folded, terms)}
      )
      SELECT m.id
      FROM matched m
      JOIN users u ON u.id = m.owner_id
      LEFT JOIN user_settings s ON s.user_id = u.id
      WHERE ${profileVisibleTo(viewerId)}
      ORDER BY m.score DESC, m.id
      LIMIT ${window.limit + 1} OFFSET ${window.offset}
    `);
    return result.rows.map((row) => row.id);
  },

  /**
   * The text of live reviews without spoilers, of authors the viewer may see, about
   * works that are open. The rating follows the author's ratings setting. As for lists,
   * the matching starts from the full-text index.
   */
  async reviews(
    db: DbExecutor,
    terms: SearchTerms,
    viewerId: string | null,
    window: PageWindow,
  ): Promise<ReviewHitRow[]> {
    const result = await db.execute<ReviewHitRow>(sql`
      WITH matched AS MATERIALIZED (
        SELECT r.id, r.user_id, r.media_id,
          ln(1 + r.like_count) AS score, r.published_at
        FROM reviews r
        WHERE r.deleted_at IS NULL AND r.moderation_state = 'visible' AND NOT r.contains_spoilers
          AND r.search_vector @@ ${tsQuery(terms)}
      ), hits AS (
        SELECT x.id, x.score, x.published_at
        FROM matched x
        JOIN users u ON u.id = x.user_id
        LEFT JOIN user_settings s ON s.user_id = u.id
        JOIN media m ON m.id = x.media_id
        WHERE ${VISIBLE} AND ${profileVisibleTo(viewerId)}
        ORDER BY x.score DESC, x.published_at DESC, x.id DESC
        LIMIT ${window.limit + 1} OFFSET ${window.offset}
      )
      SELECT r.id, r.user_id, r.media_id, r.body, r.like_count,
        CASE WHEN ${sectionAllows(viewerId, 'ratings')} THEN r.rating END AS rating,
        to_char(r.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at
      FROM hits h
      JOIN reviews r ON r.id = h.id
      JOIN users u ON u.id = r.user_id
      LEFT JOIN user_settings s ON s.user_id = u.id
      ORDER BY h.score DESC, h.published_at DESC, r.id DESC
    `);
    return result.rows;
  },
};
