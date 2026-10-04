import type { MediaKind, TrackStatus } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import type { TrackedRow } from './row';

/** What tracking needs to know about a work (visible works only). */
export interface MediaInfo {
  id: string;
  kind: MediaKind;
  parentId: string | null;
  /** The series of an episode. */
  grandparentId: string | null;
  allowedStatuses: TrackStatus[];
  verb: 'watch' | 'listen';
  tracksProgress: boolean;
}

/** A series or season, whose progress is made of its episodes. */
export interface ContainerRef {
  id: string;
  kind: 'series' | 'season';
}

export interface StoredRow extends TrackedRow {
  firstCompletedOn: string | null;
  lastCompletedOn: string | null;
}

/** Aired episodes only: unreleased ones count for neither progress nor completion. */
const AIRED = sql`(e.release_date IS NULL OR e.release_date <= current_date)`;

/**
 * Episodes under a container, aliased `e`. Specials (season 0) are tracked on
 * their own but do not count towards a series.
 */
function episodeScope(ref: ContainerRef): { from: SQL; where: SQL } {
  return ref.kind === 'series'
    ? {
        from: sql`media e JOIN media s ON s.id = e.parent_id`,
        where: sql`s.parent_id = ${ref.id} AND s.position > 0 AND e.kind = 'episode'`,
      }
    : { from: sql`media e`, where: sql`e.parent_id = ${ref.id} AND e.kind = 'episode'` };
}

/** Every season and episode below a series, or every episode of a season (any air date). */
function descendants(ref: ContainerRef): SQL {
  return ref.kind === 'series'
    ? sql`SELECT d.id FROM media d WHERE d.parent_id = ${ref.id}
          UNION ALL
          SELECT e.id FROM media e JOIN media s ON s.id = e.parent_id WHERE s.parent_id = ${ref.id}`
    : sql`SELECT d.id FROM media d WHERE d.parent_id = ${ref.id}`;
}

export type RatedRow = {
  media_id: string;
  rating: number;
  liked: boolean;
  /** UTC, microsecond precision (ISO 8601). */
  rated_at: string;
};

type RowSql = {
  status: TrackStatus | null;
  rating: number | null;
  liked: boolean;
  completion_count: number;
  progress_count: number;
  first_completed_on: string | null;
  last_completed_on: string | null;
};

const toStored = (row: RowSql): StoredRow => ({
  status: row.status,
  rating: row.rating,
  liked: row.liked,
  completionCount: row.completion_count,
  progressCount: row.progress_count,
  firstCompletedOn: row.first_completed_on,
  lastCompletedOn: row.last_completed_on,
});

export const trackingRepository = {
  /**
   * Serialises one user's tracking writes (state, diary, backlog): the roll-up
   * from episodes to seasons to series touches several rows, and two requests
   * from the same user must not interleave on them. Other users never wait.
   */
  async lockUser(db: DbExecutor, userId: string): Promise<void> {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`tracking:${userId}`}, 0))`,
    );
  },

  /** A work that can be tracked (not merged away, not adult), or undefined. */
  async mediaInfo(db: DbExecutor, mediaId: string): Promise<MediaInfo | undefined> {
    const result = await db.execute<{
      id: string;
      kind: MediaKind;
      parent_id: string | null;
      grandparent_id: string | null;
      allowed_statuses: TrackStatus[];
      consumption_verb: 'watch' | 'listen';
      tracks_progress: boolean;
    }>(sql`
      SELECT m.id, m.kind, m.parent_id, p.parent_id AS grandparent_id,
        k.allowed_statuses, k.consumption_verb, k.tracks_progress
      FROM media m
      JOIN media_kinds k ON k.code = m.kind
      LEFT JOIN media p ON p.id = m.parent_id
      WHERE m.id = ${mediaId} AND m.merged_into_id IS NULL AND NOT m.is_adult
    `);
    const row = result.rows[0];
    return row
      ? {
          id: row.id,
          kind: row.kind,
          parentId: row.parent_id,
          grandparentId: row.grandparent_id,
          allowedStatuses: row.allowed_statuses,
          verb: row.consumption_verb,
          tracksProgress: row.tracks_progress,
        }
      : undefined;
  },

  /** Current ratings for (person, work) pairs; unrated pairs are absent. Keys are `userId:mediaId`. */
  async ratingsOf(
    db: DbExecutor,
    pairs: Array<{ userId: string; mediaId: string }>,
  ): Promise<Map<string, number>> {
    if (pairs.length === 0) return new Map();
    const result = await db.execute<{ user_id: string; media_id: string; rating: number }>(sql`
      SELECT um.user_id, um.media_id, um.rating
      FROM unnest(${sql.param(pairs.map((p) => p.userId))}::uuid[],
                  ${sql.param(pairs.map((p) => p.mediaId))}::uuid[]) AS p(user_id, media_id)
      JOIN user_media um ON um.user_id = p.user_id AND um.media_id = p.media_id
      WHERE um.rating IS NOT NULL
    `);
    return new Map(result.rows.map((row) => [`${row.user_id}:${row.media_id}`, row.rating]));
  },

  async getRow(db: DbExecutor, userId: string, mediaId: string): Promise<StoredRow | null> {
    const result = await db.execute<RowSql>(sql`
      SELECT status, rating, liked, completion_count, progress_count,
        first_completed_on::text AS first_completed_on, last_completed_on::text AS last_completed_on
      FROM user_media WHERE user_id = ${userId} AND media_id = ${mediaId}
    `);
    return result.rows[0] ? toStored(result.rows[0]) : null;
  },

  /**
   * Writes a row. Timestamps follow the data: `rated_at` moves only when the
   * rating changes, `status_changed_at` only when the status does.
   */
  async upsertRow(db: DbExecutor, userId: string, mediaId: string, row: TrackedRow): Promise<void> {
    await db.execute(sql`
      INSERT INTO user_media AS um
        (user_id, media_id, status, rating, liked, completion_count, progress_count,
         rated_at, status_changed_at)
      VALUES (${userId}, ${mediaId}, ${row.status}::text, ${row.rating}::smallint, ${row.liked},
        ${row.completionCount}, ${row.progressCount},
        CASE WHEN ${row.rating}::smallint IS NULL THEN NULL ELSE now() END,
        CASE WHEN ${row.status}::text IS NULL THEN NULL ELSE now() END)
      ON CONFLICT (user_id, media_id) DO UPDATE SET
        status = EXCLUDED.status,
        rating = EXCLUDED.rating,
        liked = EXCLUDED.liked,
        completion_count = EXCLUDED.completion_count,
        progress_count = EXCLUDED.progress_count,
        rated_at = CASE
          WHEN EXCLUDED.rating IS NULL THEN NULL
          WHEN um.rating IS NOT DISTINCT FROM EXCLUDED.rating THEN um.rated_at
          ELSE now() END,
        status_changed_at = CASE
          WHEN EXCLUDED.status IS NULL THEN NULL
          WHEN um.status IS NOT DISTINCT FROM EXCLUDED.status THEN um.status_changed_at
          ELSE now() END
    `);
  },

  async deleteRow(db: DbExecutor, userId: string, mediaId: string): Promise<void> {
    await db.execute(
      sql`DELETE FROM user_media WHERE user_id = ${userId} AND media_id = ${mediaId}`,
    );
  },

  /** How many diary entries the user has for a work (history outlives the status). */
  async diaryCount(db: DbExecutor, userId: string, mediaId: string): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM diary_entries WHERE user_id = ${userId} AND media_id = ${mediaId}
    `);
    return result.rows[0]!.n;
  },

  /** Takes a work off the user's backlog; true if it was there. */
  async removeFromBacklog(db: DbExecutor, userId: string, mediaId: string): Promise<boolean> {
    const result = await db.execute(sql`
      DELETE FROM backlog_items WHERE user_id = ${userId} AND media_id = ${mediaId}
    `);
    return (result.rowCount ?? 0) > 0;
  },

  async inBacklog(db: DbExecutor, userId: string, mediaId: string): Promise<boolean> {
    const result = await db.execute<{ found: boolean }>(sql`
      SELECT EXISTS (SELECT 1 FROM backlog_items WHERE user_id = ${userId} AND media_id = ${mediaId}) AS found
    `);
    return result.rows[0]!.found;
  },

  // ── Progress ───────────────────────────────────────────────────────────────

  /** Aired episodes watched out of aired episodes, for a series or season. */
  async progress(
    db: DbExecutor,
    userId: string,
    ref: ContainerRef,
  ): Promise<{ completed: number; total: number }> {
    const { from, where } = episodeScope(ref);
    const result = await db.execute<{ completed: number; total: number }>(sql`
      SELECT count(*) FILTER (WHERE um.status = 'completed')::int AS completed, count(*)::int AS total
      FROM ${from}
      LEFT JOIN user_media um ON um.user_id = ${userId} AND um.media_id = e.id
      WHERE ${where} AND ${AIRED}
    `);
    return result.rows[0]!;
  },

  /** Children of a container with any progress: seasons of a series, watched episodes of a season. */
  async childProgress(
    db: DbExecutor,
    userId: string,
    ref: ContainerRef,
  ): Promise<Array<{ id: string; completed: number; total: number }>> {
    const result =
      ref.kind === 'series'
        ? await db.execute<{ id: string; completed: number; total: number }>(sql`
            SELECT s.id, count(*) FILTER (WHERE um.status = 'completed')::int AS completed,
              count(*)::int AS total
            FROM media s
            JOIN media e ON e.parent_id = s.id AND e.kind = 'episode' AND ${AIRED}
            LEFT JOIN user_media um ON um.user_id = ${userId} AND um.media_id = e.id
            WHERE s.parent_id = ${ref.id}
            GROUP BY s.id, s.position
            HAVING count(*) FILTER (WHERE um.status = 'completed') > 0
            ORDER BY s.position
          `)
        : await db.execute<{ id: string; completed: number; total: number }>(sql`
            SELECT e.id, 1 AS completed, 1 AS total
            FROM media e
            JOIN user_media um ON um.user_id = ${userId} AND um.media_id = e.id AND um.status = 'completed'
            WHERE e.parent_id = ${ref.id} AND e.kind = 'episode'
            ORDER BY e.position
          `);
    return result.rows;
  },

  /** Aired episodes of a container in series order (season, then episode), with their season. */
  async episodesInOrder(
    db: DbExecutor,
    ref: ContainerRef,
  ): Promise<Array<{ id: string; seasonId: string }>> {
    const { from, where } = episodeScope(ref);
    const result = await db.execute<{ id: string; season_id: string }>(sql`
      SELECT e.id, e.parent_id AS season_id
      FROM ${from}
      WHERE ${where} AND ${AIRED}
      ORDER BY ${ref.kind === 'series' ? sql`s.position, ` : sql``}e.position, e.id
    `);
    return result.rows.map((row) => ({ id: row.id, seasonId: row.season_id }));
  },

  /** Marks episodes watched; returns those that were not already. */
  async completeEpisodes(db: DbExecutor, userId: string, episodeIds: string[]): Promise<string[]> {
    if (episodeIds.length === 0) return [];
    const result = await db.execute<{ media_id: string }>(sql`
      INSERT INTO user_media AS um (user_id, media_id, status, completion_count, status_changed_at)
      SELECT ${userId}::uuid, e.id, 'completed', 1, now()
      FROM unnest(${sql.param(episodeIds)}::uuid[]) AS e(id) ORDER BY e.id
      ON CONFLICT (user_id, media_id) DO UPDATE SET
        status = 'completed',
        completion_count = greatest(um.completion_count, 1),
        status_changed_at = now()
      WHERE um.status IS DISTINCT FROM 'completed'
      RETURNING um.media_id
    `);
    return result.rows.map((row) => row.media_id);
  },

  /** The seasons and episodes under a container that have a status of the user's. */
  async trackedDescendants(db: DbExecutor, userId: string, ref: ContainerRef): Promise<string[]> {
    const result = await db.execute<{ media_id: string }>(sql`
      SELECT um.media_id FROM user_media um
      WHERE um.user_id = ${userId} AND um.status IS NOT NULL
        AND um.media_id IN (${descendants(ref)})
    `);
    return result.rows.map((row) => row.media_id);
  },

  /**
   * Clears the status of every season and episode under a container, keeping
   * their ratings and likes (a row that then says nothing is deleted).
   * Returns each cleared work with the status it had.
   */
  async clearDescendantStatuses(
    db: DbExecutor,
    userId: string,
    ref: ContainerRef,
  ): Promise<Array<{ mediaId: string; status: TrackStatus }>> {
    const result = await db.execute<{ media_id: string; status: TrackStatus }>(sql`
      WITH target AS (
        SELECT um.media_id, um.status, (um.rating IS NOT NULL OR um.liked) AS keep
        FROM user_media um
        WHERE um.user_id = ${userId} AND um.status IS NOT NULL
          AND um.media_id IN (${descendants(ref)})
        FOR UPDATE OF um
      ), cleared AS (
        UPDATE user_media um SET status = NULL, status_changed_at = NULL,
          completion_count = (SELECT count(*)::int FROM diary_entries d
                              WHERE d.user_id = um.user_id AND d.media_id = um.media_id),
          progress_count = 0
        FROM target t WHERE um.user_id = ${userId} AND um.media_id = t.media_id AND t.keep
        RETURNING um.media_id
      ), removed AS (
        DELETE FROM user_media um USING target t
        WHERE um.user_id = ${userId} AND um.media_id = t.media_id AND NOT t.keep
        RETURNING um.media_id
      )
      SELECT media_id, status FROM target
    `);
    return result.rows.map((row) => ({ mediaId: row.media_id, status: row.status }));
  },

  /** Brings completion count and first/last dates in line with the diary. */
  async refreshFromDiary(db: DbExecutor, userId: string, mediaId: string): Promise<void> {
    await db.execute(sql`
      UPDATE user_media um SET
        completion_count = greatest(d.n, CASE WHEN um.status = 'completed' THEN 1 ELSE 0 END),
        first_completed_on = d.first_on,
        last_completed_on = d.last_on
      FROM (
        SELECT count(*)::int AS n, min(consumed_on) AS first_on, max(consumed_on) AS last_on
        FROM diary_entries WHERE user_id = ${userId} AND media_id = ${mediaId}
      ) d
      WHERE um.user_id = ${userId} AND um.media_id = ${mediaId}
    `);
  },

  // ── Ratings listing ────────────────────────────────────────────────────────

  /** Rated works of one user, keyset-paginated (`recent`: newest rating first; `highest`: best first). */
  async ratedPage(
    db: DbExecutor,
    userId: string,
    options: {
      kind?: MediaKind;
      sort: 'recent' | 'highest';
      after: { rating: number; at: string; id: string } | null;
      limit: number;
    },
  ): Promise<RatedRow[]> {
    const { kind, sort, after, limit } = options;
    const keyset = after
      ? sort === 'recent'
        ? sql`AND (um.rated_at, um.media_id) < (${after.at}::timestamptz, ${after.id}::uuid)`
        : sql`AND (um.rating, um.rated_at, um.media_id) <
              (${after.rating}::smallint, ${after.at}::timestamptz, ${after.id}::uuid)`
      : sql``;
    const order =
      sort === 'recent'
        ? sql`um.rated_at DESC NULLS LAST, um.media_id DESC NULLS LAST`
        : sql`um.rating DESC NULLS LAST, um.rated_at DESC NULLS LAST, um.media_id DESC NULLS LAST`;
    const result = await db.execute<RatedRow>(sql`
      SELECT um.media_id, um.rating, um.liked,
        to_char(um.rated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS rated_at
      FROM user_media um JOIN media m ON m.id = um.media_id
      WHERE um.user_id = ${userId} AND um.rating IS NOT NULL
        AND m.merged_into_id IS NULL AND NOT m.is_adult
        ${kind ? sql`AND m.kind = ${kind}` : sql``}
        ${keyset}
      ORDER BY ${order}
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  // ── Aggregates ─────────────────────────────────────────────────────────────

  async stats(db: DbExecutor, mediaId: string) {
    const result = await db.execute<{
      rating_count: number;
      rating_sum: number;
      rating_histogram: number[];
      completed_count: number;
      in_progress_count: number;
      backlog_count: number;
      like_count: number;
      review_count: number;
    }>(sql`
      SELECT rating_count, rating_sum::float8 AS rating_sum, rating_histogram,
        completed_count, in_progress_count, backlog_count, like_count, review_count
      FROM media_stats WHERE media_id = ${mediaId}
    `);
    return result.rows[0];
  },

  /** Every work these users have a row or a backlog entry for (their erasure changes its numbers). */
  async mediaTouchedBy(db: DbExecutor, userIds: string[]): Promise<string[]> {
    if (userIds.length === 0) return [];
    const ids = sql.param(userIds);
    const result = await db.execute<{ media_id: string }>(sql`
      SELECT media_id FROM user_media WHERE user_id = ANY(${ids}::uuid[])
      UNION SELECT media_id FROM backlog_items WHERE user_id = ANY(${ids}::uuid[])
    `);
    return result.rows.map((row) => row.media_id);
  },

  /**
   * Recomputes aggregates from the user-level rows and stores those that drifted
   * (all works, or just `mediaIds`; `excludeUsers` are treated as already gone,
   * and banned accounts never count). Returns how many rows were repaired.
   */
  async recomputeStats(
    db: DbExecutor,
    options: { mediaIds?: string[]; excludeUsers?: string[] } = {},
  ): Promise<number> {
    const scope = options.mediaIds
      ? sql`media_id = ANY(${sql.param(options.mediaIds)}::uuid[])`
      : sql`true`;
    // Whose rows count: not the accounts being erased, and not banned ones (a ban takes a
    // person's ratings, completions, backlog and likes out of every work's numbers at once;
    // an unban puts them back, see `refreshStatsOf`). Suspended and deactivated accounts count.
    const notBanned = sql`NOT EXISTS (SELECT 1 FROM users banned WHERE banned.id = user_id AND banned.status = 'banned')`;
    const others = options.excludeUsers?.length
      ? sql`user_id <> ALL(${sql.param(options.excludeUsers)}::uuid[]) AND ${notBanned}`
      : notBanned;
    const result = await db.execute(sql`
      WITH ids AS (
        SELECT media_id FROM user_media WHERE ${scope} AND ${others}
        UNION SELECT media_id FROM backlog_items WHERE ${scope} AND ${others}
        UNION SELECT media_id FROM media_stats WHERE ${scope}
      ), people AS (
        SELECT media_id,
          count(*) FILTER (WHERE rating IS NOT NULL)::int AS rating_count,
          coalesce(sum(rating), 0)::bigint AS rating_sum,
          count(*) FILTER (WHERE status = 'completed')::int AS completed_count,
          count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress_count,
          count(*) FILTER (WHERE liked)::int AS like_count
        FROM user_media WHERE ${scope} AND ${others} GROUP BY media_id
      ), buckets AS (
        SELECT media_id, (rating + 9) / 10 AS bucket, count(*)::int AS n
        FROM user_media WHERE rating IS NOT NULL AND ${scope} AND ${others} GROUP BY 1, 2
      ), histograms AS (
        SELECT i.media_id, array_agg(coalesce(b.n, 0) ORDER BY g.bucket) AS histogram
        FROM ids i CROSS JOIN generate_series(1, 10) AS g(bucket)
        LEFT JOIN buckets b ON b.media_id = i.media_id AND b.bucket = g.bucket
        GROUP BY i.media_id
      ), queued AS (
        SELECT media_id, count(*)::int AS backlog_count
        FROM backlog_items WHERE ${scope} AND ${others} GROUP BY media_id
      ), fresh AS (
        SELECT i.media_id,
          coalesce(p.rating_count, 0) AS rating_count, coalesce(p.rating_sum, 0) AS rating_sum,
          h.histogram, coalesce(p.completed_count, 0) AS completed_count,
          coalesce(p.in_progress_count, 0) AS in_progress_count,
          coalesce(q.backlog_count, 0) AS backlog_count, coalesce(p.like_count, 0) AS like_count
        FROM ids i
        JOIN histograms h ON h.media_id = i.media_id
        LEFT JOIN people p ON p.media_id = i.media_id
        LEFT JOIN queued q ON q.media_id = i.media_id
        -- A work nobody has rated, completed, liked or queued needs no row (a paused
        -- season, say); an existing row is still brought back to zero.
        WHERE EXISTS (SELECT 1 FROM media_stats cur WHERE cur.media_id = i.media_id)
          OR coalesce(p.rating_count, 0) + coalesce(p.completed_count, 0)
             + coalesce(p.in_progress_count, 0) + coalesce(p.like_count, 0)
             + coalesce(q.backlog_count, 0) > 0
      )
      INSERT INTO media_stats AS s
        (media_id, rating_count, rating_sum, rating_histogram,
         completed_count, in_progress_count, backlog_count, like_count)
      SELECT media_id, rating_count, rating_sum, histogram,
        completed_count, in_progress_count, backlog_count, like_count
      FROM fresh ORDER BY media_id
      ON CONFLICT (media_id) DO UPDATE SET
        rating_count = EXCLUDED.rating_count, rating_sum = EXCLUDED.rating_sum,
        rating_histogram = EXCLUDED.rating_histogram,
        completed_count = EXCLUDED.completed_count, in_progress_count = EXCLUDED.in_progress_count,
        backlog_count = EXCLUDED.backlog_count, like_count = EXCLUDED.like_count,
        updated_at = now()
      WHERE (s.rating_count, s.rating_sum, s.rating_histogram, s.completed_count,
             s.in_progress_count, s.backlog_count, s.like_count)
        IS DISTINCT FROM
            (EXCLUDED.rating_count, EXCLUDED.rating_sum, EXCLUDED.rating_histogram,
             EXCLUDED.completed_count, EXCLUDED.in_progress_count, EXCLUDED.backlog_count,
             EXCLUDED.like_count)
    `);
    return result.rowCount ?? 0;
  },

  /** Fixes `progress_count` of series and seasons that drifted (episodes aired since, repairs). */
  async reconcileProgress(db: DbExecutor): Promise<number> {
    const result = await db.execute(sql`
      WITH watched AS (
        SELECT um.user_id, e.parent_id AS season_id, s.parent_id AS series_id,
          s.position AS season_position
        FROM user_media um
        JOIN media e ON e.id = um.media_id AND e.kind = 'episode'
        JOIN media s ON s.id = e.parent_id
        WHERE um.status = 'completed' AND ${AIRED}
      ), counted AS (
        SELECT user_id, season_id AS container_id, count(*)::int AS n FROM watched GROUP BY 1, 2
        UNION ALL
        SELECT user_id, series_id, count(*)::int FROM watched WHERE season_position > 0 GROUP BY 1, 2
      ), expected AS (
        SELECT um.user_id, um.media_id, coalesce(c.n, 0) AS n
        FROM user_media um
        JOIN media m ON m.id = um.media_id AND m.kind IN ('series', 'season')
        LEFT JOIN counted c ON c.user_id = um.user_id AND c.container_id = um.media_id
      )
      UPDATE user_media um SET progress_count = x.n
      FROM expected x
      WHERE um.user_id = x.user_id AND um.media_id = x.media_id
        AND um.progress_count IS DISTINCT FROM x.n
    `);
    return result.rowCount ?? 0;
  },
};
