import {
  STATS_CAST_DEPTH,
  TASTE_MIN_TITLES,
  TASTE_PEOPLE_MIN_SCORE,
  type RecommendationFeedback,
  type RecommendationSource,
  type RelationType,
  type StatsCategory,
  type TasteType,
} from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import type { StoredReason } from '../../db/schema/recommendations';
import { SUMMARY_COLUMNS, SUMMARY_JOINS, VISIBLE, type SummaryRow } from '../media/repository';
import { sectionAllows, sectionVisibleTo } from '../social/visibility-sql';
import { notYetMine } from './unseen';

/** Picks are worked out again after this many hours (or when the person's profile changes). */
export const PICKS_REFRESH_HOURS = 6;
/** Picks nobody has opened for this long are dropped by the nightly job. */
export const PICKS_RETENTION_DAYS = 14;

/** What the candidate search takes from each signal. */
export const SEARCH = {
  themes: 8,
  perTheme: 40,
  people: 16,
  perPerson: 12,
  neighbours: 40,
  perNeighbour: 40,
  neighbourPool: 300,
  followed: 300,
  perFollowed: 40,
  followedPool: 200,
  followedDays: 120,
  loved: 80,
} as const;

/** A top-level film, series or album that is listed (not merged away, nothing adult); the work is `m`. */
const TOP = sql`m.parent_id IS NULL AND m.kind IN ('film', 'series', 'album') AND ${VISIBLE}`;

/** The statistics category of the work `m`: anime is a film or series with the anime format. */
const CATEGORY = sql`(CASE WHEN m.kind = 'album' THEN 'album'
  WHEN EXISTS (SELECT 1 FROM media_genres ag JOIN genres agg ON agg.id = ag.genre_id
    WHERE ag.media_id = m.id AND agg.slug = 'anime') THEN 'anime'
  ELSE m.kind END)`;

/**
 * The work `m` is of this statistics category (exclusive: anime is not among the films or the
 * series). Cheaper than `CATEGORY = x` over the whole catalog: the kind comes first.
 */
function inCategory(category: StatsCategory | undefined): SQL {
  const anime = sql`EXISTS (SELECT 1 FROM media_genres ag JOIN genres agg ON agg.id = ag.genre_id
    WHERE ag.media_id = m.id AND agg.slug = 'anime')`;
  switch (category) {
    case undefined:
      return sql`TRUE`;
    case 'album':
      return sql`m.kind = 'album'`;
    case 'anime':
      return sql`m.kind IN ('film', 'series') AND ${anime}`;
    default:
      return sql`m.kind = ${category} AND NOT ${anime}`;
  }
}

const uuids = (ids: readonly string[]) => sql`${sql.param([...ids])}::uuid[]`;

const ISO = (column: string): SQL =>
  sql.raw(`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

/** A person whose taste is close to the viewer's and whose ratings the viewer may use. */
export type Neighbour = { userId: string; similarity: number; mean: number | null };

export type RelatedRow = {
  pickId: string;
  lovedId: string;
  relation: RelationType;
  role: 'pick_is' | 'loved_is';
  rating: number | null;
  liked: boolean;
};

export type FeatureRow = { mediaId: string; type: TasteType; id: string };

export type WorkInfo = {
  mediaId: string;
  category: StatsCategory;
  acclaim: number;
  ratingCount: number;
  ratingSum: number;
};

export type OpinionRow = { userId: string; mediaId: string; rating: number | null; liked: boolean };

export type StoredPick = {
  mediaId: string;
  category: StatsCategory;
  score: number;
  sources: RecommendationSource[];
  reasons: StoredReason[];
};

/** A pick as it is read: the summary of the work with the numbers shown on its card. */
export type PickRow = SummaryRow & {
  category: StatsCategory;
  sources: RecommendationSource[];
  reasons: StoredReason[];
  rating_count: number | null;
  rating_sum: number | null;
};

export type HiddenRow = SummaryRow & { feedback: RecommendationFeedback; at: string };

export const recommendationsRepository = {
  // ── Who counts as "people like you" ─────────────────────────────────────────

  /**
   * The people whose taste is closest to the viewer's, best first, from the cache of matches:
   * only those whose diary and ratings are open to the viewer, not muted, with a profile. The
   * people the viewer follows are included here (their taste may well be close); the match list
   * leaves them out only because they need no introduction.
   */
  async neighbours(db: DbExecutor, viewerId: string, limit: number): Promise<Neighbour[]> {
    const result = await db.execute<{ other_id: string; score: number; mean: number | null }>(sql`
      WITH pairs AS MATERIALIZED (
        (SELECT m.user_b AS other_id, m.score FROM taste_matches m
          WHERE m.user_a = ${viewerId} AND m.score >= ${TASTE_PEOPLE_MIN_SCORE}
          ORDER BY m.score DESC, m.user_b LIMIT 200)
        UNION ALL
        (SELECT m.user_a, m.score FROM taste_matches m
          WHERE m.user_b = ${viewerId} AND m.score >= ${TASTE_PEOPLE_MIN_SCORE}
          ORDER BY m.score DESC, m.user_a LIMIT 200)
      )
      SELECT p.other_id, p.score::int AS score, t.rating_mean::float8 AS mean
      FROM pairs p
      JOIN users u ON u.id = p.other_id
      LEFT JOIN user_settings s ON s.user_id = u.id
      JOIN user_taste t ON t.user_id = u.id
      WHERE u.id <> ${viewerId}::uuid AND t.titles >= ${TASTE_MIN_TITLES}
        AND ${sectionVisibleTo(viewerId, 'diary')} AND ${sectionAllows(viewerId, 'ratings')}
        AND NOT EXISTS (SELECT 1 FROM mutes mu WHERE mu.muter_id = ${viewerId}::uuid AND mu.muted_id = u.id)
      ORDER BY p.score DESC, p.other_id
      LIMIT ${limit}
    `);
    return result.rows.map((row) => ({
      userId: row.other_id,
      similarity: row.score / 100,
      mean: row.mean,
    }));
  },

  // ── Candidates, one query per signal ────────────────────────────────────────

  /**
   * Works with the genres and formats the viewer leans towards and by the people behind their
   * taste: the best rated of each, leaving out what is already theirs. Index-served per trait
   * (the genre index and the person's credits).
   */
  async contentCandidates(db: DbExecutor, viewerId: string): Promise<string[]> {
    const result = await db.execute<{ media_id: string }>(sql`
      WITH themes AS MATERIALIZED (
        SELECT feature_id::int AS genre_id FROM user_taste_features
        WHERE user_id = ${viewerId} AND feature_type IN ('genre', 'format')
        ORDER BY weight DESC LIMIT ${SEARCH.themes}
      ), people AS MATERIALIZED (
        SELECT feature_type, feature_id::uuid AS person_id FROM user_taste_features
        WHERE user_id = ${viewerId} AND feature_type IN ('director', 'creator', 'artist', 'actor')
        ORDER BY weight * (CASE WHEN feature_type IN ('director', 'artist') THEN 2 ELSE 1 END) DESC
        LIMIT ${SEARCH.people}
      ), by_theme AS MATERIALIZED (
        SELECT x.media_id FROM themes t
        CROSS JOIN LATERAL (
          SELECT m.id AS media_id
          FROM media_genres mg
          JOIN media m ON m.id = mg.media_id
          JOIN media_stats st ON st.media_id = m.id
          WHERE mg.genre_id = t.genre_id AND ${TOP} AND ${notYetMine(viewerId)}
          ORDER BY st.acclaim_score DESC NULLS LAST, st.popularity_score DESC NULLS LAST,
            m.id DESC NULLS LAST
          LIMIT ${SEARCH.perTheme}) x
      ), by_person AS MATERIALIZED (
        SELECT x.media_id FROM people p
        CROSS JOIN LATERAL (
          SELECT m.id AS media_id
          FROM media_credits c
          JOIN media m ON m.id = c.media_id
          JOIN media_stats st ON st.media_id = m.id
          WHERE c.person_id = p.person_id
            AND c.role = (CASE p.feature_type WHEN 'actor' THEN 'cast' ELSE p.feature_type END)
            AND (c.role <> 'cast' OR c.position < ${STATS_CAST_DEPTH})
            AND ${TOP} AND ${notYetMine(viewerId)}
          GROUP BY m.id, st.acclaim_score, st.popularity_score
          ORDER BY st.acclaim_score DESC NULLS LAST, st.popularity_score DESC NULLS LAST,
            m.id DESC NULLS LAST
          LIMIT ${SEARCH.perPerson}) x
      )
      SELECT media_id FROM by_theme UNION SELECT media_id FROM by_person
    `);
    return result.rows.map((row) => row.media_id);
  },

  /** Works related to what the viewer loved (rated four stars or more, or liked) and is not theirs yet. */
  async relatedCandidates(db: DbExecutor, viewerId: string): Promise<RelatedRow[]> {
    const result = await db.execute<{
      pick_id: string;
      loved_id: string;
      relation: RelationType;
      role: 'pick_is' | 'loved_is';
      rating: number | null;
      liked: boolean;
    }>(sql`
      WITH loved AS MATERIALIZED (
        SELECT um.media_id, um.rating, um.liked
        FROM user_media um JOIN media m ON m.id = um.media_id
        WHERE um.user_id = ${viewerId} AND (um.rating >= 80 OR um.liked) AND ${TOP}
        ORDER BY um.rating DESC NULLS LAST, um.updated_at DESC NULLS LAST
        LIMIT ${SEARCH.loved}
      )
      SELECT r.other AS pick_id, l.media_id AS loved_id, r.type AS relation, r.role,
        l.rating, l.liked
      FROM loved l
      CROSS JOIN LATERAL (
        SELECT mr.from_media_id AS other, mr.type, 'pick_is' AS role
          FROM media_relations mr WHERE mr.to_media_id = l.media_id
        UNION ALL
        SELECT mr.to_media_id, mr.type, 'loved_is'
          FROM media_relations mr WHERE mr.from_media_id = l.media_id
      ) r
      JOIN media m ON m.id = r.other
      WHERE ${TOP} AND ${notYetMine(viewerId)}
    `);
    return result.rows.map((row) => ({
      pickId: row.pick_id,
      lovedId: row.loved_id,
      relation: row.relation,
      role: row.role,
      rating: row.rating,
      liked: row.liked,
    }));
  },

  /** What the viewer's neighbours rated highest and the viewer has not got, the most-loved first. */
  async neighbourCandidates(db: DbExecutor, viewerId: string, nb: readonly Neighbour[]) {
    if (nb.length === 0) return [] as string[];
    const result = await db.execute<{ media_id: string }>(sql`
      WITH nb AS MATERIALIZED (
        SELECT * FROM unnest(${uuids(nb.map((n) => n.userId))},
          ${sql.param(nb.map((n) => n.similarity))}::float8[]) AS n(user_id, sim)
      ), loved AS MATERIALIZED (
        SELECT x.media_id, nb.sim
        FROM nb
        CROSS JOIN LATERAL (
          SELECT um.media_id
          FROM user_media um JOIN media m ON m.id = um.media_id
          WHERE um.user_id = nb.user_id AND um.rating >= 80 AND ${TOP} AND ${notYetMine(viewerId)}
          ORDER BY um.rating DESC NULLS LAST, um.rated_at DESC NULLS LAST
          LIMIT ${SEARCH.perNeighbour}) x
      )
      SELECT media_id FROM loved GROUP BY media_id
      ORDER BY sum(sim) DESC, media_id DESC LIMIT ${SEARCH.neighbourPool}
    `);
    return result.rows.map((row) => row.media_id);
  },

  /**
   * What the people the viewer follows rated four stars or more lately, and the viewer has not got:
   * for each work, how many of them. Only people whose ratings are open to the viewer, not muted;
   * each is probed on their own (the most recent follows first), so the cost follows how many the
   * viewer follows, up to `SEARCH.followed`.
   */
  async followingCandidates(
    db: DbExecutor,
    viewerId: string,
  ): Promise<Array<{ mediaId: string; count: number }>> {
    const result = await db.execute<{ media_id: string; n: number }>(sql`
      WITH followed AS MATERIALIZED (
        SELECT f.followee_id AS user_id FROM follows f
        WHERE f.follower_id = ${viewerId}::uuid AND f.status = 'accepted'
          AND NOT EXISTS (SELECT 1 FROM mutes mu
            WHERE mu.muter_id = ${viewerId}::uuid AND mu.muted_id = f.followee_id)
        ORDER BY f.created_at DESC NULLS LAST LIMIT ${SEARCH.followed}
      ), loved AS MATERIALIZED (
        SELECT r.media_id
        FROM followed fo
        CROSS JOIN LATERAL (
          SELECT u.id FROM users u LEFT JOIN user_settings s ON s.user_id = u.id
          WHERE u.id = fo.user_id AND ${sectionVisibleTo(viewerId, 'ratings')}
        ) allowed
        CROSS JOIN LATERAL (
          SELECT um.media_id
          FROM user_media um JOIN media m ON m.id = um.media_id
          WHERE um.user_id = fo.user_id AND um.rating >= 80
            AND um.rated_at > now() - make_interval(days => ${SEARCH.followedDays})
            AND ${TOP} AND ${notYetMine(viewerId)}
          ORDER BY um.rated_at DESC NULLS LAST LIMIT ${SEARCH.perFollowed}) r
      )
      SELECT media_id, count(*)::int AS n FROM loved GROUP BY media_id
      ORDER BY n DESC, media_id DESC LIMIT ${SEARCH.followedPool}
    `);
    return result.rows.map((row) => ({ mediaId: row.media_id, count: row.n }));
  },

  // ── Evidence about the candidates ───────────────────────────────────────────

  /** The listed top-level works among these, with their category and how well they are rated. */
  async info(db: DbExecutor, ids: readonly string[]): Promise<WorkInfo[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<{
      id: string;
      category: StatsCategory;
      acclaim: number;
      rating_count: number;
      rating_sum: number;
    }>(sql`
      SELECT m.id, ${CATEGORY} AS category, coalesce(st.acclaim_score, 70)::float8 AS acclaim,
        coalesce(st.rating_count, 0) AS rating_count, coalesce(st.rating_sum, 0)::float8 AS rating_sum
      FROM media m LEFT JOIN media_stats st ON st.media_id = m.id
      WHERE m.id = ANY(${uuids(ids)}) AND ${TOP}
    `);
    return result.rows.map((row) => ({
      mediaId: row.id,
      category: row.category,
      acclaim: row.acclaim,
      ratingCount: row.rating_count,
      ratingSum: row.rating_sum,
    }));
  },

  /**
   * The features of these works in the vocabulary of taste, as the statistics count them: the
   * category (the kind of thing), genres and formats, the decade, and the directors, creators,
   * artists and first-billed cast.
   */
  async features(db: DbExecutor, ids: readonly string[]): Promise<FeatureRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<{
      media_id: string;
      feature_type: TasteType;
      feature_id: string;
    }>(
      sql`
        SELECT m.id AS media_id, 'kind' AS feature_type, ${CATEGORY} AS feature_id
          FROM media m WHERE m.id = ANY(${uuids(ids)})
        UNION ALL
        SELECT m.id, 'decade', ((m.release_year / 10) * 10)::text
          FROM media m WHERE m.id = ANY(${uuids(ids)}) AND m.release_year IS NOT NULL
        UNION ALL
        SELECT mg.media_id, g.type, g.id::text
          FROM media_genres mg
          JOIN genres g ON g.id = mg.genre_id AND g.type IN ('genre', 'format')
          WHERE mg.media_id = ANY(${uuids(ids)})
        UNION ALL
        SELECT DISTINCT cr.media_id,
          CASE cr.role WHEN 'cast' THEN 'actor' ELSE cr.role END, cr.person_id::text
          FROM media_credits cr
          JOIN people pe ON pe.id = cr.person_id AND pe.merged_into_id IS NULL
          WHERE cr.media_id = ANY(${uuids(ids)})
            AND (cr.role IN ('director', 'creator', 'artist')
              OR (cr.role = 'cast' AND cr.position < ${STATS_CAST_DEPTH}))
      `,
    );
    return result.rows.map((row) => ({
      mediaId: row.media_id,
      type: row.feature_type,
      id: row.feature_id,
    }));
  },

  /** What these people rated or liked among these works. */
  async opinions(
    db: DbExecutor,
    userIds: readonly string[],
    mediaIds: readonly string[],
  ): Promise<OpinionRow[]> {
    if (userIds.length === 0 || mediaIds.length === 0) return [];
    const result = await db.execute<{
      user_id: string;
      media_id: string;
      rating: number | null;
      liked: boolean;
    }>(sql`
      SELECT um.user_id, um.media_id, um.rating, um.liked FROM user_media um
      WHERE um.user_id = ANY(${uuids(userIds)}) AND um.media_id = ANY(${uuids(mediaIds)})
        AND (um.rating IS NOT NULL OR um.liked)
    `);
    return result.rows.map((row) => ({
      userId: row.user_id,
      mediaId: row.media_id,
      rating: row.rating,
      liked: row.liked,
    }));
  },

  // ── The cache of picks ──────────────────────────────────────────────────────

  /** Do the viewer's picks need working out again (never done, the profile changed, or they are old)? */
  async picksAreStale(db: DbExecutor, userId: string): Promise<boolean> {
    const result = await db.execute<{ stale: boolean }>(sql`
      SELECT (recs_computed_at IS NULL OR recs_computed_at < computed_at
        OR recs_computed_at < now() - make_interval(hours => ${PICKS_REFRESH_HOURS})) AS stale
      FROM user_taste WHERE user_id = ${userId}
    `);
    return result.rows[0]?.stale ?? false;
  },

  /** Only one request at a time works a person's picks out; the others read what is there. */
  async tryLockPicks(db: DbExecutor, userId: string): Promise<boolean> {
    const result = await db.execute<{ locked: boolean }>(sql`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`recs:${userId}`}, 0)) AS locked
    `);
    return result.rows[0]?.locked ?? false;
  },

  /** Replaces the person's picks and notes when it was done. */
  async savePicks(db: DbExecutor, userId: string, picks: readonly StoredPick[]): Promise<void> {
    await db.execute(sql`DELETE FROM recommendations WHERE user_id = ${userId}`);
    if (picks.length > 0) {
      const col = (pick: (p: StoredPick) => unknown) => sql.param(picks.map(pick));
      await db.execute(sql`
        INSERT INTO recommendations (user_id, media_id, category, score, sources, reasons)
        SELECT ${userId}, d.media_id, d.category, d.score,
          string_to_array(d.sources, ','), d.reasons::jsonb
        FROM unnest(${col((p) => p.mediaId)}::uuid[], ${col((p) => p.category)}::text[],
          ${col((p) => p.score)}::float8[], ${col((p) => p.sources.join(','))}::text[],
          ${col((p) => JSON.stringify(p.reasons))}::text[])
          AS d(media_id, category, score, sources, reasons)
      `);
    }
    await db.execute(sql`UPDATE user_taste SET recs_computed_at = now() WHERE user_id = ${userId}`);
  },

  /**
   * The person's stored picks that are still picks: listed, and not theirs by now (seen, rated,
   * queued, hidden). Best first, of a category or all.
   */
  async picks(
    db: DbExecutor,
    viewerId: string,
    category: StatsCategory | undefined,
    limit: number,
  ): Promise<PickRow[]> {
    const result = await db.execute<PickRow>(sql`
      SELECT ${SUMMARY_COLUMNS}, r.category, r.sources, r.reasons,
        st.rating_count, st.rating_sum::float8 AS rating_sum
      FROM recommendations r
      JOIN media m ON m.id = r.media_id ${SUMMARY_JOINS}
      LEFT JOIN media_stats st ON st.media_id = m.id
      WHERE r.user_id = ${viewerId} ${category ? sql`AND r.category = ${category}` : sql``}
        AND ${TOP} AND ${notYetMine(viewerId)}
      ORDER BY r.score DESC NULLS LAST, r.media_id DESC NULLS LAST
      LIMIT ${limit}
    `);
    return result.rows;
  },

  /** Well-rated works the viewer has not got, to fill what personal picks leave of a page. */
  async fill(
    db: DbExecutor,
    viewerId: string,
    kind: StatsCategory | undefined,
    exclude: readonly string[],
    limit: number,
  ): Promise<PickRow[]> {
    if (limit <= 0) return [];
    const result = await db.execute<PickRow>(sql`
      SELECT ${SUMMARY_COLUMNS}, ${CATEGORY} AS category, ARRAY['popular']::text[] AS sources,
        '[]'::jsonb AS reasons, st.rating_count, st.rating_sum::float8 AS rating_sum
      FROM media_stats st
      JOIN media m ON m.id = st.media_id ${SUMMARY_JOINS}
      WHERE ${TOP} AND ${inCategory(kind)} AND ${notYetMine(viewerId)}
        AND m.id <> ALL(${uuids(exclude)})
      ORDER BY st.acclaim_score DESC NULLS LAST, st.popularity_score DESC NULLS LAST,
        m.id DESC NULLS LAST
      LIMIT ${limit}
    `);
    return result.rows;
  },

  async deleteOldPicks(db: DbExecutor): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM recommendations
      WHERE computed_at < now() - make_interval(days => ${PICKS_RETENTION_DAYS})
    `);
    return result.rowCount ?? 0;
  },

  // ── The people behind a pick, as the viewer may see them now ────────────────

  /** How many of these people loved each of these works (rated four stars or more, or liked). */
  async lovedCounts(
    db: DbExecutor,
    userIds: readonly string[],
    mediaIds: readonly string[],
  ): Promise<Map<string, number>> {
    if (userIds.length === 0 || mediaIds.length === 0) return new Map();
    const result = await db.execute<{ media_id: string; n: number }>(sql`
      SELECT um.media_id, count(*)::int AS n FROM user_media um
      WHERE um.user_id = ANY(${uuids(userIds)}) AND um.media_id = ANY(${uuids(mediaIds)})
        AND (um.rating >= 80 OR um.liked)
      GROUP BY um.media_id
    `);
    return new Map(result.rows.map((row) => [row.media_id, row.n]));
  },

  /**
   * Which of the people the viewer follows loved each of these works, as the viewer may see it
   * now: their ratings open to the viewer, not muted, no block either way. The count and up to
   * three of them (the latest first).
   */
  async followingLovers(
    db: DbExecutor,
    viewerId: string,
    mediaIds: readonly string[],
  ): Promise<Map<string, { count: number; sample: string[] }>> {
    if (mediaIds.length === 0) return new Map();
    const result = await db.execute<{ media_id: string; n: number; sample: string[] }>(sql`
      SELECT um.media_id, count(*)::int AS n,
        (array_agg(um.user_id ORDER BY um.updated_at DESC NULLS LAST, um.user_id))[1:3] AS sample
      FROM follows f
      JOIN users u ON u.id = f.followee_id
      LEFT JOIN user_settings s ON s.user_id = u.id
      JOIN user_media um ON um.user_id = u.id AND um.media_id = ANY(${uuids(mediaIds)})
      WHERE f.follower_id = ${viewerId}::uuid AND f.status = 'accepted'
        AND (um.rating >= 80 OR um.liked)
        AND ${sectionVisibleTo(viewerId, 'ratings')}
        AND NOT EXISTS (SELECT 1 FROM mutes mu
          WHERE mu.muter_id = ${viewerId}::uuid AND mu.muted_id = f.followee_id)
      GROUP BY um.media_id
    `);
    return new Map(result.rows.map((row) => [row.media_id, { count: row.n, sample: row.sample }]));
  },

  // ── Feedback ────────────────────────────────────────────────────────────────

  async setFeedback(
    db: DbExecutor,
    userId: string,
    mediaId: string,
    feedback: RecommendationFeedback,
  ): Promise<void> {
    await db.execute(sql`
      INSERT INTO recommendation_feedback (user_id, media_id, feedback)
      VALUES (${userId}, ${mediaId}, ${feedback})
      ON CONFLICT (user_id, media_id) DO UPDATE SET feedback = EXCLUDED.feedback, created_at = now()
    `);
  },

  async clearFeedback(db: DbExecutor, userId: string, mediaId: string): Promise<void> {
    await db.execute(
      sql`DELETE FROM recommendation_feedback WHERE user_id = ${userId} AND media_id = ${mediaId}`,
    );
  },

  /** What the person hid from their picks, the latest first (listed works only). */
  async hidden(
    db: DbExecutor,
    userId: string,
    limit: number,
  ): Promise<{ total: number; rows: HiddenRow[] }> {
    const [total, rows] = await Promise.all([
      db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM recommendation_feedback rf JOIN media m ON m.id = rf.media_id
        WHERE rf.user_id = ${userId} AND ${TOP}
      `),
      db.execute<HiddenRow>(sql`
        SELECT ${SUMMARY_COLUMNS}, rf.feedback, ${ISO('rf.created_at')} AS at
        FROM recommendation_feedback rf
        JOIN media m ON m.id = rf.media_id ${SUMMARY_JOINS}
        WHERE rf.user_id = ${userId} AND ${TOP}
        ORDER BY rf.created_at DESC NULLS LAST, rf.media_id DESC NULLS LAST
        LIMIT ${limit}
      `),
    ]);
    return { total: total.rows[0]?.n ?? 0, rows: rows.rows };
  },
};
