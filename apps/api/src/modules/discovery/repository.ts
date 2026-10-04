import {
  ACCLAIM_MIN_RATINGS,
  FOLLOWING_WINDOW_DAYS,
  NEW_RELEASE_DAYS,
  POPULAR_REVIEW_DAYS,
  type ExploreKind,
} from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import {
  RELEASE_SORT,
  SUMMARY_COLUMNS,
  SUMMARY_JOINS,
  VISIBLE,
  type SummaryRow,
} from '../media/repository';
import type { ReviewHitRow } from '../search/repository';
import { profileVisibleTo, sectionAllows, sectionVisibleTo } from '../social/visibility-sql';

/**
 * The scores behind Explore and Browse (ADR-046). They are written here, hourly, and
 * only here: the tracking path stays cheap. The formulas are the ones the migration
 * used to fill the columns the first time.
 *
 *  - popularity: how many ways people engaged, weighted;
 *  - acclaim: the Bayesian average rating on the 0–100 scale, with eight votes of
 *    prior at 70, so one 100 does not outrank a hundred 90s;
 *  - gem: acclaim minus a penalty that grows with popularity, so the loved and the
 *    little seen come first;
 *  - trending: recent events, each worth its weight halved every three days, rolled
 *    up from episodes and tracks to their series or album.
 */
export const POPULARITY = sql`(rating_count * 2 + completed_count * 3 + in_progress_count * 2
  + backlog_count + like_count + review_count * 4)`;
export const ACCLAIM = sql`((rating_sum + 560)::float8 / (rating_count + 8))`;
const TREND_WINDOW_DAYS = 14;
const TREND_HALF_LIFE_DAYS = 3;

export type FriendRow = { media_id: string; friends: number; user_ids: string[] };

/** A work on a shelf: the summary plus the numbers it ranks by. */
export type ShelfRow = SummaryRow & { rating_count: number; rating_sum: number };

/** The kinds a shelf may be narrowed to: anime is a format of films and series. */
export function narrow(kind: ExploreKind | undefined): SQL {
  switch (kind) {
    case undefined:
      return sql`m.kind IN ('film', 'series', 'album')`;
    case 'anime':
      return sql`m.kind IN ('film', 'series') AND EXISTS (
        SELECT 1 FROM media_genres mg JOIN genres g ON g.id = mg.genre_id
        WHERE mg.media_id = m.id AND g.slug = 'anime')`;
    default:
      return sql`m.kind = ${kind}`;
  }
}

async function shelf(
  db: DbExecutor,
  kind: ExploreKind | undefined,
  where: SQL,
  order: SQL,
  limit: number,
): Promise<ShelfRow[]> {
  const result = await db.execute<ShelfRow>(sql`
    SELECT ${SUMMARY_COLUMNS}, st.rating_count, st.rating_sum::float8 AS rating_sum
    FROM media_stats st
    JOIN media m ON m.id = st.media_id ${SUMMARY_JOINS}
    WHERE m.parent_id IS NULL AND ${VISIBLE} AND ${narrow(kind)} AND ${where}
    ORDER BY ${order}
    LIMIT ${limit}
  `);
  return result.rows;
}

export const discoveryRepository = {
  /** Recomputes the three scores that follow from the counts; returns the rows that changed. */
  async refreshScores(db: DbExecutor): Promise<number> {
    const result = await db.execute(sql`
      WITH fresh AS (
        SELECT media_id, ${POPULARITY} AS popularity, ${ACCLAIM} AS acclaim,
          ${ACCLAIM} - 8 * ln(1 + ${POPULARITY}) AS gem
        FROM media_stats
      )
      UPDATE media_stats s SET popularity_score = f.popularity, acclaim_score = f.acclaim,
        gem_score = f.gem, scored_at = now()
      FROM fresh f
      WHERE s.media_id = f.media_id
        AND (s.popularity_score, s.acclaim_score, s.gem_score)
          IS DISTINCT FROM (f.popularity, f.acclaim, f.gem)
    `);
    return result.rowCount ?? 0;
  },

  /**
   * Recomputes `trending_score` from the last two weeks of logs, ratings, reviews and
   * queued works, and sets every other work back to zero. Imported history is not news,
   * and banned accounts do not count (as for every other number about a work).
   */
  async refreshTrending(db: DbExecutor): Promise<number> {
    const result = await db.execute(sql`
      WITH events AS (
        SELECT d.media_id, 3.0 AS weight, d.created_at AS at, d.user_id FROM diary_entries d
          WHERE d.source <> 'import' AND d.created_at > now() - make_interval(days => ${TREND_WINDOW_DAYS})
        UNION ALL
        SELECT um.media_id, 2.0, um.rated_at, um.user_id FROM user_media um
          WHERE um.rating IS NOT NULL AND um.rated_at > now() - make_interval(days => ${TREND_WINDOW_DAYS})
        UNION ALL
        SELECT b.media_id, 1.0, b.added_at, b.user_id FROM backlog_items b
          WHERE b.added_at > now() - make_interval(days => ${TREND_WINDOW_DAYS})
        UNION ALL
        SELECT r.media_id, 4.0, r.published_at, r.user_id FROM reviews r
          WHERE r.deleted_at IS NULL AND r.moderation_state = 'visible'
            AND r.published_at > now() - make_interval(days => ${TREND_WINDOW_DAYS})
      ), scored AS (
        SELECT coalesce(p2.id, p1.id, m.id) AS media_id,
          sum(e.weight * power(0.5, extract(epoch FROM now() - e.at) / (${TREND_HALF_LIFE_DAYS} * 86400.0)))
            AS score
        FROM events e
        JOIN users u ON u.id = e.user_id AND u.status <> 'banned'
        JOIN media m ON m.id = e.media_id
        LEFT JOIN media p1 ON p1.id = m.parent_id
        LEFT JOIN media p2 ON p2.id = p1.parent_id
        GROUP BY 1
      ), set_new AS (
        UPDATE media_stats s SET trending_score = sc.score
        FROM scored sc
        WHERE s.media_id = sc.media_id AND s.trending_score IS DISTINCT FROM sc.score
        RETURNING s.media_id
      ), cleared AS (
        UPDATE media_stats SET trending_score = 0
        WHERE trending_score > 0 AND media_id NOT IN (SELECT media_id FROM scored)
        RETURNING media_id
      )
      SELECT (SELECT count(*) FROM set_new) + (SELECT count(*) FROM cleared) AS changed
    `);
    return Number((result.rows[0] as { changed: string | number }).changed);
  },

  // ── Shelves of works ─────────────────────────────────────────────────────────

  trending: (db: DbExecutor, kind: ExploreKind | undefined, limit: number) =>
    shelf(
      db,
      kind,
      sql`st.trending_score > 0`,
      sql`st.trending_score DESC NULLS LAST, m.id DESC NULLS LAST`,
      limit,
    ),

  popular: (db: DbExecutor, kind: ExploreKind | undefined, limit: number) =>
    shelf(
      db,
      kind,
      sql`st.popularity_score > 0`,
      sql`st.popularity_score DESC NULLS LAST, m.id DESC NULLS LAST`,
      limit,
    ),

  acclaimed: (db: DbExecutor, kind: ExploreKind | undefined, limit: number) =>
    shelf(
      db,
      kind,
      sql`st.rating_count >= ${ACCLAIM_MIN_RATINGS}`,
      sql`st.acclaim_score DESC NULLS LAST, m.id DESC NULLS LAST`,
      limit,
    ),

  gems: (db: DbExecutor, kind: ExploreKind | undefined, limit: number) =>
    shelf(
      db,
      kind,
      sql`st.rating_count >= ${ACCLAIM_MIN_RATINGS} AND st.acclaim_score >= 70`,
      sql`st.gem_score DESC NULLS LAST, m.id DESC NULLS LAST`,
      limit,
    ),

  /** Released in the last weeks (not announced), the most engaged with first. */
  newReleases: (db: DbExecutor, kind: ExploreKind | undefined, limit: number) =>
    shelf(
      db,
      kind,
      sql`m.release_date IS NOT NULL
        AND ${RELEASE_SORT} BETWEEN current_date - ${NEW_RELEASE_DAYS}::int AND current_date`,
      sql`st.popularity_score DESC, ${RELEASE_SORT} DESC, m.id DESC`,
      limit,
    ),

  /**
   * Works the people the viewer follows rated or logged lately, most people first.
   * Only what each person's settings let the viewer see, never blocked or muted people.
   * Episodes and tracks count for their series or album.
   */
  async friendsLately(
    db: DbExecutor,
    viewerId: string,
    kind: ExploreKind | undefined,
    limit: number,
  ): Promise<FriendRow[]> {
    const result = await db.execute<FriendRow>(sql`
      WITH followed AS MATERIALIZED (
        SELECT f.followee_id AS user_id FROM follows f
        WHERE f.follower_id = ${viewerId}::uuid AND f.status = 'accepted'
          AND NOT EXISTS (SELECT 1 FROM mutes mu
            WHERE mu.muter_id = ${viewerId}::uuid AND mu.muted_id = f.followee_id)
      ), lately AS (
        -- Each followed person is checked and probed on their own (LATERAL), so the work follows
        -- the number of people followed, never the number of members.
        SELECT fo.user_id, r.media_id
        FROM followed fo
        CROSS JOIN LATERAL (
          SELECT u.id FROM users u LEFT JOIN user_settings s ON s.user_id = u.id
          WHERE u.id = fo.user_id AND ${sectionVisibleTo(viewerId, 'ratings')}
        ) allowed
        CROSS JOIN LATERAL (
          SELECT um.media_id FROM user_media um
          WHERE um.user_id = fo.user_id AND um.rating IS NOT NULL
            AND um.rated_at > now() - make_interval(days => ${FOLLOWING_WINDOW_DAYS})
          ORDER BY um.rated_at DESC LIMIT 50) r
        UNION
        SELECT fo.user_id, d.media_id
        FROM followed fo
        CROSS JOIN LATERAL (
          SELECT u.id FROM users u LEFT JOIN user_settings s ON s.user_id = u.id
          WHERE u.id = fo.user_id AND ${sectionVisibleTo(viewerId, 'diary')}
        ) allowed
        CROSS JOIN LATERAL (
          SELECT de.media_id FROM diary_entries de
          WHERE de.user_id = fo.user_id
            AND de.consumed_on >= current_date - ${FOLLOWING_WINDOW_DAYS}::int
          ORDER BY de.consumed_on DESC, de.id DESC LIMIT 50) d
      ), rooted AS (
        SELECT DISTINCT l.user_id, coalesce(p2.id, p1.id, m.id) AS media_id
        FROM lately l
        JOIN media m ON m.id = l.media_id
        LEFT JOIN media p1 ON p1.id = m.parent_id
        LEFT JOIN media p2 ON p2.id = p1.parent_id
      )
      SELECT m.id AS media_id, count(*)::int AS friends,
        (array_agg(ro.user_id ORDER BY ro.user_id))[1:3] AS user_ids
      FROM rooted ro
      JOIN media m ON m.id = ro.media_id
      LEFT JOIN media_stats st ON st.media_id = m.id
      WHERE m.parent_id IS NULL AND ${VISIBLE} AND ${narrow(kind)}
      GROUP BY m.id, st.popularity_score
      ORDER BY friends DESC, coalesce(st.popularity_score, 0) DESC, m.id DESC
      LIMIT ${limit}
    `);
    return result.rows;
  },

  /** Rating numbers for works (by id), for the friends shelf. */
  async ratingsOf(
    db: DbExecutor,
    ids: string[],
  ): Promise<Map<string, { rating_count: number; rating_sum: number }>> {
    if (ids.length === 0) return new Map();
    const result = await db.execute<{
      media_id: string;
      rating_count: number;
      rating_sum: number;
    }>(sql`
      SELECT media_id, rating_count, rating_sum::float8 AS rating_sum FROM media_stats
      WHERE media_id = ANY(${sql.param(ids)}::uuid[])
    `);
    return new Map(result.rows.map((row) => [row.media_id, row]));
  },

  // ── Lists and reviews ───────────────────────────────────────────────────────

  /** Public lists with something in them, most liked first; ids in order. */
  async popularLists(db: DbExecutor, viewerId: string | null, limit: number): Promise<string[]> {
    const result = await db.execute<{ id: string }>(sql`
      SELECT l.id
      FROM lists l
      JOIN users u ON u.id = l.owner_id
      LEFT JOIN user_settings s ON s.user_id = u.id
      WHERE l.visibility = 'public' AND l.moderation_state = 'visible' AND l.item_count > 0
        AND ${profileVisibleTo(viewerId)}
      ORDER BY l.like_count DESC NULLS LAST, l.created_at DESC NULLS LAST, l.id DESC NULLS LAST
      LIMIT ${limit}
    `);
    return result.rows.map((row) => row.id);
  },

  /** The month's most liked reviews that give nothing away (no spoilers), of people the viewer may see. */
  async popularReviews(
    db: DbExecutor,
    viewerId: string | null,
    kind: ExploreKind | undefined,
    limit: number,
  ): Promise<ReviewHitRow[]> {
    const result = await db.execute<ReviewHitRow>(sql`
      WITH hits AS (
        SELECT r.id
        FROM reviews r
        JOIN users u ON u.id = r.user_id
        LEFT JOIN user_settings s ON s.user_id = u.id
        JOIN media m ON m.id = r.media_id
        WHERE r.deleted_at IS NULL AND r.moderation_state = 'visible' AND NOT r.contains_spoilers
          AND r.published_at > now() - make_interval(days => ${POPULAR_REVIEW_DAYS})
          AND ${VISIBLE} AND ${narrowReviewKind(kind)}
          AND ${profileVisibleTo(viewerId)}
        ORDER BY r.like_count DESC, r.published_at DESC, r.id DESC
        LIMIT ${limit}
      )
      SELECT r.id, r.user_id, r.media_id, r.body, r.like_count,
        CASE WHEN ${sectionAllows(viewerId, 'ratings')} THEN r.rating END AS rating,
        to_char(r.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at
      FROM reviews r
      JOIN users u ON u.id = r.user_id
      LEFT JOIN user_settings s ON s.user_id = u.id
      WHERE r.id IN (SELECT id FROM hits)
      ORDER BY r.like_count DESC, r.published_at DESC, r.id DESC
    `);
    return result.rows;
  },
};

/** Reviews of a kind of work: a review may be of an episode or a track, which count for their parent. */
function narrowReviewKind(kind: ExploreKind | undefined): SQL {
  switch (kind) {
    case undefined:
      return sql`TRUE`;
    case 'anime':
      return sql`m.kind IN ('film', 'series') AND EXISTS (
        SELECT 1 FROM media_genres mg JOIN genres g ON g.id = mg.genre_id
        WHERE mg.media_id = m.id AND g.slug = 'anime')`;
    default:
      return sql`m.kind = ${kind}`;
  }
}
