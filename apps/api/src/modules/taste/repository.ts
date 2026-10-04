import {
  TASTE_LOVE_RATING,
  TASTE_MIN_TITLES,
  TASTE_PEOPLE_MIN_SCORE,
  TASTE_TYPES,
  type StatsCategory,
  type TasteType,
} from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { VISIBLE } from '../media/repository';
import { sectionAllows, sectionVisibleTo } from '../social/visibility-sql';
import type { FeatureStat, Totals, Trait } from './algorithm';

/** Match caches older than this are dropped by the nightly job. */
export const MATCH_RETENTION_DAYS = 30;
/** A person's list of similar people is worked out again after this many hours. */
export const MATCHES_REFRESH_HOURS = 6;
/** How many people are scored for one list. */
export const CANDIDATE_LIMIT = 150;

/**
 * SQL for the titles that count (as in the statistics): top-level films, series and
 * albums nobody merged away, nothing adult. The work is `m`.
 */
const TITLE = sql`m.kind IN ('film', 'series', 'album') AND ${VISIBLE}`;

/** A title is loved when it is rated four stars or more, or liked. `row` is a `user_media` alias. */
const loved = (row: string): SQL =>
  sql.raw(`(${row}.rating >= ${TASTE_LOVE_RATING} OR ${row}.liked)`);

/** The rarity weight of a loved title: `idf(people, people who rated, completed or liked it)`. `ms` is its `media_stats`. */
const itemWeight = (people: number): SQL => sql`(1.0 + ln(greatest(1.0,
  (${people}::float8 + 1.0) / (greatest(coalesce(ms.rating_count, 0), coalesce(ms.completed_count, 0),
    coalesce(ms.like_count, 0))::float8 + 1.0))))`;

const ISO = (column: string): SQL =>
  sql.raw(`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

export type StoredTrait = Trait;

export type TasteSummary = {
  titles: number;
  rated: number;
  ratingMean: number | null;
  computedAt: string;
};

/** Everything a person's side of a match needs. */
export type ViewerSide = {
  titles: number;
  ratingMean: number | null;
  loveCount: number;
  loveWeight: number;
  types: Set<TasteType>;
};

/** What the database knows of a candidate against the viewer, before the algorithm. */
export type CandidateEvidence = {
  userId: string;
  titles: number;
  ratingMean: number | null;
  coRated: { n: number; xy: number; xx: number; yy: number };
  loveCount: number;
  loveWeight: number;
  loveCountBoth: number;
  loveWeightBoth: number;
};

export type PersonRow = {
  other_id: string;
  score: number;
  confidence: number;
  co_rated: number;
  loved_together: number;
  computed_at: string;
};

export type SharedTitleRow = {
  media_id: string;
  you: number | null;
  them: number | null;
};

/** Eligibility of a person to be offered to the viewer (aliases `u`, `s` and `t` = user_taste). */
function eligible(viewerId: string): SQL {
  return sql`u.id <> ${viewerId}::uuid
    AND ${sectionVisibleTo(viewerId, 'diary')} AND ${sectionAllows(viewerId, 'ratings')}
    AND NOT EXISTS (SELECT 1 FROM mutes mu WHERE mu.muter_id = ${viewerId}::uuid AND mu.muted_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM follows fo
      WHERE fo.follower_id = ${viewerId}::uuid AND fo.followee_id = u.id)
    AND t.titles >= ${TASTE_MIN_TITLES}`;
}

const uuids = (ids: readonly string[]) => sql`${sql.param([...ids])}::uuid[]`;

export const tasteRepository = {
  // ── What a profile is made from ─────────────────────────────────────────────

  /**
   * The all-time statistics of the person, in the shape the algorithm reads: one stat per
   * feature (summed over categories, a title belongs to exactly one), the kinds they watch
   * as features of type `kind`, and the totals.
   */
  async statistics(
    db: DbExecutor,
    userId: string,
  ): Promise<{ stats: FeatureStat[]; totals: Totals }> {
    const result = await db.execute<{
      feature_type: string;
      feature_id: string;
      category: StatsCategory;
      works: number;
      rated_count: number;
      rating_sum: number;
    }>(sql`
      SELECT feature_type, feature_id, category, works, rated_count, rating_sum
      FROM user_feature_stats
      WHERE user_id = ${userId} AND period = 'all'
        AND feature_type IN ('total', 'genre', 'format', 'decade', 'director', 'creator', 'actor', 'artist')
    `);
    const totals: Totals = { titles: 0, rated: 0, ratingSum: 0 };
    const bucket = new Map<string, FeatureStat>();
    const add = (type: TasteType, id: string, row: (typeof result.rows)[number]) => {
      const key = `${type}|${id}`;
      const stat = bucket.get(key) ?? { type, id, works: 0, rated: 0, ratingSum: 0 };
      stat.works += row.works;
      stat.rated += row.rated_count;
      stat.ratingSum += row.rating_sum;
      bucket.set(key, stat);
    };
    for (const row of result.rows) {
      if (row.feature_type === 'total') {
        totals.titles += row.works;
        totals.rated += row.rated_count;
        totals.ratingSum += row.rating_sum;
        add('kind', row.category, row);
      } else {
        add(row.feature_type as TasteType, row.feature_id, row);
      }
    }
    return { stats: [...bucket.values()], totals };
  },

  async peopleCount(db: DbExecutor): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM user_taste`);
    return result.rows[0]?.n ?? 0;
  },

  /** How many people have each of these traits (a trait nobody has is absent). */
  async documentFrequencies(
    db: DbExecutor,
    stats: ReadonlyArray<Pick<FeatureStat, 'type' | 'id'>>,
  ): Promise<Map<string, number>> {
    if (stats.length === 0) return new Map();
    const result = await db.execute<{
      feature_type: TasteType;
      feature_id: string;
      people: number;
    }>(
      sql`
        SELECT d.feature_type, d.feature_id, d.people
        FROM taste_feature_df d
        JOIN unnest(${sql.param(stats.map((s) => s.type))}::text[], ${sql.param(stats.map((s) => s.id))}::text[])
          AS k(feature_type, feature_id) USING (feature_type, feature_id)
      `,
    );
    return new Map(result.rows.map((row) => [`${row.feature_type}|${row.feature_id}`, row.people]));
  },

  /** Stores the person's profile, replacing the traits they had (the caller holds their lock). */
  async replace(
    db: DbExecutor,
    userId: string,
    summary: { titles: number; rated: number; ratingMean: number | null },
    traits: readonly Trait[],
  ): Promise<void> {
    await db.execute(sql`DELETE FROM user_taste_features WHERE user_id = ${userId}`);
    if (traits.length > 0) {
      const col = (pick: (t: Trait) => string | number) => sql.param(traits.map(pick));
      await db.execute(sql`
        INSERT INTO user_taste_features
          (user_id, feature_type, feature_id, weight, works, rated_count, rating_sum)
        SELECT ${userId}, d.feature_type, d.feature_id, d.weight, d.works, d.rated, d.rating_sum
        FROM unnest(${col((t) => t.type)}::text[], ${col((t) => t.id)}::text[],
          ${col((t) => t.weight)}::float8[], ${col((t) => t.works)}::int[],
          ${col((t) => t.rated)}::int[], ${col((t) => t.ratingSum)}::int[])
          AS d(feature_type, feature_id, weight, works, rated, rating_sum)
      `);
    }
    await db.execute(sql`
      INSERT INTO user_taste (user_id, computed_at, titles, rated, rating_mean)
      VALUES (${userId}, now(), ${summary.titles}, ${summary.rated}, ${summary.ratingMean})
      ON CONFLICT (user_id) DO UPDATE SET computed_at = now(), titles = EXCLUDED.titles,
        rated = EXCLUDED.rated, rating_mean = EXCLUDED.rating_mean
    `);
  },

  // ── Freshness ───────────────────────────────────────────────────────────────

  /**
   * Is the stored profile at least as new as the person's statistics? A person whose statistics
   * never changed has nothing to work out and counts as fresh.
   */
  async isFresh(db: DbExecutor, userId: string): Promise<boolean> {
    const result = await db.execute<{ fresh: boolean }>(sql`
      SELECT (s.stats_changed_at IS NULL OR coalesce(t.computed_at >= s.stats_changed_at, false)) AS fresh
      FROM user_stats s LEFT JOIN user_taste t ON t.user_id = s.user_id
      WHERE s.user_id = ${userId}
    `);
    return result.rows[0]?.fresh ?? true;
  },

  /** People whose statistics changed since their profile was made (or who have none), oldest change first. */
  async due(db: DbExecutor, limit: number): Promise<string[]> {
    const result = await db.execute<{ user_id: string }>(sql`
      SELECT s.user_id FROM user_stats s LEFT JOIN user_taste t ON t.user_id = s.user_id
      WHERE s.stats_changed_at IS NOT NULL
        AND (t.computed_at IS NULL OR t.computed_at < s.stats_changed_at)
      ORDER BY s.stats_changed_at, s.user_id
      LIMIT ${limit}
    `);
    return result.rows.map((row) => row.user_id);
  },

  /** The profiles made longest ago, for the nightly re-check. */
  async oldest(db: DbExecutor, limit: number): Promise<string[]> {
    const result = await db.execute<{ user_id: string }>(sql`
      SELECT user_id FROM user_taste ORDER BY computed_at, user_id LIMIT ${limit}
    `);
    return result.rows.map((row) => row.user_id);
  },

  /** Counts people per trait afresh, replacing the table in one transaction. Returns the traits. */
  async refreshDocumentFrequencies(db: DbExecutor): Promise<number> {
    await db.execute(sql`DELETE FROM taste_feature_df`);
    const result = await db.execute(sql`
      INSERT INTO taste_feature_df (feature_type, feature_id, people)
      SELECT feature_type, feature_id, count(*)::int FROM user_taste_features GROUP BY 1, 2
    `);
    return result.rowCount ?? 0;
  },

  async deleteOldMatches(db: DbExecutor): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM taste_matches WHERE computed_at < now() - make_interval(days => ${MATCH_RETENTION_DAYS})
    `);
    return result.rowCount ?? 0;
  },

  // ── Reads ───────────────────────────────────────────────────────────────────

  async summary(db: DbExecutor, userId: string): Promise<TasteSummary | undefined> {
    const result = await db.execute<TasteSummary>(sql`
      SELECT titles, rated, rating_mean::float8 AS "ratingMean", ${ISO('computed_at')} AS "computedAt"
      FROM user_taste WHERE user_id = ${userId}
    `);
    return result.rows[0];
  },

  async traits(db: DbExecutor, userIds: readonly string[]): Promise<Map<string, StoredTrait[]>> {
    const grouped = new Map<string, StoredTrait[]>();
    if (userIds.length === 0) return grouped;
    const result = await db.execute<{
      user_id: string;
      feature_type: TasteType;
      feature_id: string;
      weight: number;
      works: number;
      rated_count: number;
      rating_sum: number;
    }>(sql`
      SELECT user_id, feature_type, feature_id, weight::float8 AS weight, works, rated_count, rating_sum
      FROM user_taste_features WHERE user_id = ANY(${uuids(userIds)})
      ORDER BY user_id, feature_type, weight DESC, feature_id
    `);
    for (const row of result.rows) {
      const list = grouped.get(row.user_id) ?? [];
      list.push({
        type: row.feature_type,
        id: row.feature_id,
        weight: row.weight,
        works: row.works,
        rated: row.rated_count,
        ratingSum: row.rating_sum,
      });
      grouped.set(row.user_id, list);
    }
    return grouped;
  },

  async genres(
    db: DbExecutor,
    ids: readonly number[],
  ): Promise<Map<number, { slug: string; name: string }>> {
    if (ids.length === 0) return new Map();
    const result = await db.execute<{ id: number; slug: string; name: string }>(sql`
      SELECT id, slug, name FROM genres WHERE id = ANY(${sql.param([...ids])}::int[])
    `);
    return new Map(result.rows.map((row) => [row.id, { slug: row.slug, name: row.name }]));
  },

  // ── Evidence for matches ────────────────────────────────────────────────────

  /** The viewer's side of every match: titles, mean, and what they love, weighted by rarity. */
  async viewerSide(db: DbExecutor, userId: string, people: number): Promise<ViewerSide> {
    // One after the other: `db` may be a transaction, which has one connection.
    const summary = await db.execute<{ titles: number; mean: number | null }>(sql`
      SELECT titles, rating_mean::float8 AS mean FROM user_taste WHERE user_id = ${userId}
    `);
    const loves = await db.execute<{ n: number; w: number }>(sql`
      SELECT count(*)::int AS n, coalesce(sum(${itemWeight(people)}), 0)::float8 AS w
      FROM user_media um
      JOIN media m ON m.id = um.media_id
      LEFT JOIN media_stats ms ON ms.media_id = um.media_id
      WHERE um.user_id = ${userId} AND ${loved('um')} AND ${TITLE}
    `);
    const types = await db.execute<{ feature_type: TasteType }>(sql`
      SELECT DISTINCT feature_type FROM user_taste_features WHERE user_id = ${userId}
    `);
    return {
      titles: summary.rows[0]?.titles ?? 0,
      ratingMean: summary.rows[0]?.mean ?? null,
      loveCount: loves.rows[0]?.n ?? 0,
      loveWeight: loves.rows[0]?.w ?? 0,
      types: new Set(types.rows.map((row) => row.feature_type)),
    };
  },

  /** The types of trait each of these people has. */
  async typesOf(db: DbExecutor, userIds: readonly string[]): Promise<Map<string, Set<TasteType>>> {
    const result = await db.execute<{ user_id: string; types: TasteType[] }>(sql`
      SELECT user_id, array_agg(DISTINCT feature_type) AS types FROM user_taste_features
      WHERE user_id = ANY(${uuids(userIds)}) GROUP BY user_id
    `);
    return new Map(result.rows.map((row) => [row.user_id, new Set(row.types)]));
  },

  /** Σ weight × weight over the traits both have, per type, for the viewer against each candidate. */
  async dots(
    db: DbExecutor,
    viewerId: string,
    candidateIds: readonly string[],
  ): Promise<Map<string, Partial<Record<TasteType, number>>>> {
    const result = await db.execute<{ user_id: string; feature_type: TasteType; dot: number }>(sql`
      SELECT b.user_id, a.feature_type, sum(a.weight::float8 * b.weight::float8) AS dot
      FROM user_taste_features a
      JOIN user_taste_features b
        ON b.feature_type = a.feature_type AND b.feature_id = a.feature_id
      WHERE a.user_id = ${viewerId} AND b.user_id = ANY(${uuids(candidateIds)})
      GROUP BY b.user_id, a.feature_type
    `);
    const byUser = new Map<string, Partial<Record<TasteType, number>>>();
    for (const row of result.rows) {
      const dots = byUser.get(row.user_id) ?? {};
      dots[row.feature_type] = row.dot;
      byUser.set(row.user_id, dots);
    }
    return byUser;
  },

  /**
   * What the viewer's ratings and favourites say against each candidate's: the pairs both
   * rated (centred on each person's own mean) and the favourites each has, weighted by
   * rarity, and those both have. One pass over the candidates' rows.
   */
  async evidence(
    db: DbExecutor,
    viewerId: string,
    viewerMean: number | null,
    candidateIds: readonly string[],
    people: number,
  ): Promise<CandidateEvidence[]> {
    const result = await db.execute<{
      user_id: string;
      titles: number;
      mean: number | null;
      co_n: number;
      xy: number;
      xx: number;
      yy: number;
      love_n: number;
      love_w: number;
      both_n: number;
      both_w: number;
    }>(sql`
      WITH me AS MATERIALIZED (
        SELECT um.media_id, um.rating, ${loved('um')} AS loved
        FROM user_media um JOIN media m ON m.id = um.media_id
        WHERE um.user_id = ${viewerId} AND (um.rating IS NOT NULL OR um.liked) AND ${TITLE}
      ), cand AS MATERIALIZED (
        SELECT b.user_id, b.media_id, b.rating, ${loved('b')} AS loved
        FROM user_media b JOIN media m ON m.id = b.media_id
        WHERE b.user_id = ANY(${uuids(candidateIds)}) AND (b.rating IS NOT NULL OR b.liked) AND ${TITLE}
      )
      SELECT t.user_id, t.titles, t.rating_mean::float8 AS mean,
        count(*) FILTER (WHERE c.rating IS NOT NULL AND me.rating IS NOT NULL)::int AS co_n,
        coalesce(sum((me.rating - ${viewerMean}::float8) * (c.rating - t.rating_mean))
          FILTER (WHERE c.rating IS NOT NULL AND me.rating IS NOT NULL), 0)::float8 AS xy,
        coalesce(sum((me.rating - ${viewerMean}::float8) ^ 2)
          FILTER (WHERE c.rating IS NOT NULL AND me.rating IS NOT NULL), 0)::float8 AS xx,
        coalesce(sum((c.rating - t.rating_mean) ^ 2)
          FILTER (WHERE c.rating IS NOT NULL AND me.rating IS NOT NULL), 0)::float8 AS yy,
        count(*) FILTER (WHERE c.loved)::int AS love_n,
        coalesce(sum(${itemWeight(people)}) FILTER (WHERE c.loved), 0)::float8 AS love_w,
        count(*) FILTER (WHERE c.loved AND me.loved)::int AS both_n,
        coalesce(sum(${itemWeight(people)}) FILTER (WHERE c.loved AND me.loved), 0)::float8 AS both_w
      FROM user_taste t
      LEFT JOIN cand c ON c.user_id = t.user_id
      LEFT JOIN me ON me.media_id = c.media_id
      LEFT JOIN media_stats ms ON ms.media_id = c.media_id
      WHERE t.user_id = ANY(${uuids(candidateIds)})
      GROUP BY t.user_id, t.titles, t.rating_mean
    `);
    return result.rows.map((row) => ({
      userId: row.user_id,
      titles: row.titles,
      ratingMean: row.mean,
      coRated: { n: row.co_n, xy: row.xy, xx: row.xx, yy: row.yy },
      loveCount: row.love_n,
      loveWeight: row.love_w,
      loveCountBoth: row.both_n,
      loveWeightBoth: row.both_w,
    }));
  },

  // ── Explaining one match ────────────────────────────────────────────────────

  /** Titles both rated, with both ratings. */
  async coRated(db: DbExecutor, viewerId: string, otherId: string): Promise<SharedTitleRow[]> {
    const result = await db.execute<SharedTitleRow>(sql`
      SELECT um.media_id, um.rating AS you, b.rating AS them
      FROM user_media um
      JOIN user_media b ON b.media_id = um.media_id AND b.user_id = ${otherId}
      JOIN media m ON m.id = um.media_id
      WHERE um.user_id = ${viewerId} AND um.rating IS NOT NULL AND b.rating IS NOT NULL AND ${TITLE}
    `);
    return result.rows;
  },

  /** Titles both love, the least seen first. */
  async lovedTogether(
    db: DbExecutor,
    viewerId: string,
    otherId: string,
    people: number,
    limit: number,
  ): Promise<SharedTitleRow[]> {
    const result = await db.execute<SharedTitleRow>(sql`
      SELECT um.media_id, um.rating AS you, b.rating AS them
      FROM user_media um
      JOIN user_media b ON b.media_id = um.media_id AND b.user_id = ${otherId}
      JOIN media m ON m.id = um.media_id
      LEFT JOIN media_stats ms ON ms.media_id = um.media_id
      WHERE um.user_id = ${viewerId} AND ${loved('um')} AND ${loved('b')} AND ${TITLE}
      ORDER BY ${itemWeight(people)} DESC, um.media_id
      LIMIT ${limit}
    `);
    return result.rows;
  },

  // ── The cache of matches and the list of people ─────────────────────────────

  async saveMatches(
    db: DbExecutor,
    viewerId: string,
    rows: ReadonlyArray<{
      otherId: string;
      score: number;
      confidence: number;
      coRated: number;
      lovedTogether: number;
    }>,
  ): Promise<void> {
    if (rows.length === 0) return;
    const col = (pick: (row: (typeof rows)[number]) => string | number) =>
      sql.param(rows.map(pick));
    await db.execute(sql`
      INSERT INTO taste_matches
        (user_a, user_b, score, confidence, co_rated, loved_together, computed_at)
      SELECT least(${viewerId}::uuid, d.other), greatest(${viewerId}::uuid, d.other),
        d.score, d.confidence, d.co_rated, d.loved, now()
      FROM unnest(${col((r) => r.otherId)}::uuid[], ${col((r) => r.score)}::int[],
        ${col((r) => r.confidence)}::float8[], ${col((r) => r.coRated)}::int[],
        ${col((r) => r.lovedTogether)}::int[]) AS d(other, score, confidence, co_rated, loved)
      ON CONFLICT (user_a, user_b) DO UPDATE SET score = EXCLUDED.score,
        confidence = EXCLUDED.confidence, co_rated = EXCLUDED.co_rated,
        loved_together = EXCLUDED.loved_together, computed_at = EXCLUDED.computed_at
    `);
  },

  /** Does the viewer's list of similar people need working out again? */
  async matchesAreStale(db: DbExecutor, userId: string): Promise<boolean> {
    const result = await db.execute<{ stale: boolean }>(sql`
      SELECT (matches_computed_at IS NULL OR matches_computed_at < computed_at
        OR matches_computed_at < now() - make_interval(hours => ${MATCHES_REFRESH_HOURS})) AS stale
      FROM user_taste WHERE user_id = ${userId}
    `);
    return result.rows[0]?.stale ?? false;
  },

  /** Only one request at a time works a person's list out; the others read what is there. */
  async tryLockMatches(db: DbExecutor, userId: string): Promise<boolean> {
    const result = await db.execute<{ locked: boolean }>(sql`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`taste.matches:${userId}`}, 0)) AS locked
    `);
    return result.rows[0]?.locked ?? false;
  },

  async markMatchesComputed(db: DbExecutor, userId: string): Promise<void> {
    await db.execute(
      sql`UPDATE user_taste SET matches_computed_at = now() WHERE user_id = ${userId}`,
    );
  },

  /**
   * People who might share the viewer's taste, best signals first: those who lean towards the
   * viewer's strongest distinctive traits (genres, formats and the people behind the work: not the
   * decade or the kind of thing, which nearly everybody shares), who love what the viewer loves
   * (half a point each), and the people followed by the people the viewer follows. Only people
   * the viewer may be offered (`eligible`).
   */
  async candidates(db: DbExecutor, viewerId: string, limit: number): Promise<string[]> {
    const result = await db.execute<{ user_id: string }>(sql`
      WITH mine AS MATERIALIZED (
        SELECT feature_type, feature_id, weight FROM user_taste_features
        WHERE user_id = ${viewerId}
          AND feature_type IN ('genre', 'format', 'director', 'creator', 'actor', 'artist')
        ORDER BY weight DESC LIMIT 24
      ), by_traits AS MATERIALIZED (
        SELECT x.user_id, sum(least(mine.weight, x.weight))::float8 AS signal
        FROM mine
        CROSS JOIN LATERAL (
          SELECT f.user_id, f.weight FROM user_taste_features f
          WHERE f.feature_type = mine.feature_type AND f.feature_id = mine.feature_id
            AND f.user_id <> ${viewerId}
          ORDER BY f.weight DESC LIMIT 60) x
        GROUP BY x.user_id
      ), my_loves AS MATERIALIZED (
        SELECT um.media_id FROM user_media um JOIN media m ON m.id = um.media_id
        WHERE um.user_id = ${viewerId} AND ${loved('um')} AND ${TITLE}
        ORDER BY um.updated_at DESC LIMIT 60
      ), by_loves AS MATERIALIZED (
        SELECT x.user_id, count(*)::float8 * 0.5 AS signal
        FROM my_loves l
        CROSS JOIN LATERAL (
          SELECT b.user_id FROM user_media b
          WHERE b.media_id = l.media_id AND b.user_id <> ${viewerId} AND ${loved('b')}
          LIMIT 40) x
        GROUP BY x.user_id
      ), by_graph AS MATERIALIZED (
        SELECT f2.followee_id AS user_id, count(*)::float8 * 0.1 AS signal
        FROM follows f1 JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.status = 'accepted'
        WHERE f1.follower_id = ${viewerId} AND f1.status = 'accepted'
          AND f2.followee_id <> ${viewerId}
        GROUP BY f2.followee_id
      ), ranked AS MATERIALIZED (
        -- Every stage is computed once: left to itself the planner may choose to run this aggregate
        -- again for each person it joins to (2 500 times in a measured run), or not, by luck of the statistics.
        SELECT user_id, sum(signal) AS signal FROM (
          SELECT user_id, signal FROM by_traits
          UNION ALL SELECT user_id, signal FROM by_loves
          UNION ALL SELECT user_id, signal FROM by_graph) pool
        GROUP BY user_id
      )
      SELECT u.id AS user_id
      FROM ranked p
      JOIN users u ON u.id = p.user_id
      LEFT JOIN user_settings s ON s.user_id = u.id
      JOIN user_taste t ON t.user_id = u.id
      WHERE ${eligible(viewerId)}
      ORDER BY p.signal DESC, u.id
      LIMIT ${limit}
    `);
    return result.rows.map((row) => row.user_id);
  },

  /** The viewer's best matches that are still eligible to be offered, best first. */
  async people(db: DbExecutor, viewerId: string, limit: number): Promise<PersonRow[]> {
    const result = await db.execute<PersonRow>(sql`
      WITH pairs AS MATERIALIZED (
        (SELECT m.user_b AS other_id, m.score, m.confidence, m.co_rated, m.loved_together, m.computed_at
          FROM taste_matches m WHERE m.user_a = ${viewerId}
          ORDER BY m.score DESC, m.user_b LIMIT 300)
        UNION ALL
        (SELECT m.user_a, m.score, m.confidence, m.co_rated, m.loved_together, m.computed_at
          FROM taste_matches m WHERE m.user_b = ${viewerId}
          ORDER BY m.score DESC, m.user_a LIMIT 300)
      )
      SELECT p.other_id, p.score::int AS score, p.confidence::float8 AS confidence,
        p.co_rated, p.loved_together, ${ISO('p.computed_at')} AS computed_at
      FROM pairs p
      JOIN users u ON u.id = p.other_id
      LEFT JOIN user_settings s ON s.user_id = u.id
      JOIN user_taste t ON t.user_id = u.id
      WHERE p.score >= ${TASTE_PEOPLE_MIN_SCORE} AND ${eligible(viewerId)}
      ORDER BY p.score DESC, p.confidence DESC, p.other_id
      LIMIT ${limit}
    `);
    return result.rows;
  },
};

/** The types, in the order traits are listed. */
export const TRAIT_TYPES = TASTE_TYPES;
