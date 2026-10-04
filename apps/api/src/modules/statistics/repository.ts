import type { StatsCategory, StatsFeature } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import {
  emptyContribution,
  featureKey,
  periodKey,
  type Contribution,
  type Counters,
  type FeatureRow,
  type PeriodRow,
} from './contribution';

const CHUNK = 5000;

function* chunks<T>(rows: readonly T[]): Generator<T[]> {
  for (let start = 0; start < rows.length; start += CHUNK) yield rows.slice(start, start + CHUNK);
}

/** A row of the top lists, before names are attached. */
export type TopRow = {
  feature_type: StatsFeature;
  feature_id: string;
  works: number;
  rated_count: number;
  rating_sum: number;
};

export type TotalRow = {
  category: StatsCategory;
  works: number;
  rated_count: number;
  rating_sum: number;
};

export type MonthRow = {
  month: string;
  category: StatsCategory;
  titles: number;
  parts: number;
  rewatches: number;
  minutes: number;
};

/** How a list is ordered: by number of works (ratings may break ties, or must not), or by average rating. */
export type TopOrder = 'count' | 'count_blind' | 'rating';

export const statisticsRepository = {
  // ── Baseline ───────────────────────────────────────────────────────────────

  /** Are this person's stored rows a complete baseline? */
  async hasBaseline(db: DbExecutor, userId: string): Promise<boolean> {
    const result = await db.execute<{ ok: boolean }>(sql`
      SELECT stats_checked_at IS NOT NULL AS ok FROM user_stats WHERE user_id = ${userId}
    `);
    return result.rows[0]?.ok ?? false;
  },

  async setBaseline(db: DbExecutor, userId: string): Promise<void> {
    await db.execute(sql`
      INSERT INTO user_stats (user_id, stats_checked_at) VALUES (${userId}, now())
      ON CONFLICT (user_id) DO UPDATE SET stats_checked_at = now()
    `);
  },

  /** The stored rows can no longer be trusted: rebuild them before the next use. */
  async clearBaseline(db: DbExecutor, userIds: readonly string[]): Promise<void> {
    if (userIds.length === 0) return;
    await db.execute(sql`
      UPDATE user_stats SET stats_checked_at = NULL
      WHERE user_id = ANY(${sql.param([...userIds])}::uuid[]) AND stats_checked_at IS NOT NULL
    `);
  },

  // ── Stored rows ────────────────────────────────────────────────────────────

  /** Everything stored for the person, in the shape of a contribution. */
  async stored(db: DbExecutor, userId: string): Promise<Contribution> {
    const result = emptyContribution();
    const features = await db.execute<{
      period: string;
      category: StatsCategory;
      feature_type: StatsFeature;
      feature_id: string;
      works: number;
      rated_count: number;
      rating_sum: number;
    }>(sql`
      SELECT period, category, feature_type, feature_id, works, rated_count, rating_sum
      FROM user_feature_stats WHERE user_id = ${userId}
    `);
    for (const row of features.rows) {
      const mapped: FeatureRow = {
        period: row.period,
        category: row.category,
        featureType: row.feature_type,
        featureId: row.feature_id,
        works: row.works,
        ratedCount: row.rated_count,
        ratingSum: row.rating_sum,
      };
      result.features.set(featureKey(mapped), mapped);
    }
    const periods = await db.execute<PeriodRow>(sql`
      SELECT month::text AS month, category, titles, parts, rewatches, minutes
      FROM user_period_stats WHERE user_id = ${userId}
    `);
    for (const row of periods.rows) result.periods.set(periodKey(row), { ...row });
    const counters = await db.execute<Counters>(sql`
      SELECT liked_count AS liked, in_progress_count AS watching, paused_count AS paused,
        dropped_count AS dropped, backlog_count AS backlog
      FROM user_stats WHERE user_id = ${userId}
    `);
    if (counters.rows[0]) result.counters = { ...counters.rows[0] };
    return result;
  },

  /**
   * Adds a difference (entries may be negative) to the stored rows. The caller holds
   * the person's tracking lock, so nobody else writes these rows meanwhile. Counters
   * never go below zero and a row that reaches zero is deleted: a person's request
   * must not fail on drift (the nightly job rebuilds it).
   */
  async apply(db: DbExecutor, userId: string, delta: Contribution): Promise<void> {
    for (const part of chunks([...delta.features.values()])) {
      const col = (pick: (row: FeatureRow) => string | number) => sql.param(part.map(pick));
      const rows = sql`
        unnest(${col((r) => r.period)}::text[], ${col((r) => r.category)}::text[],
          ${col((r) => r.featureType)}::text[], ${col((r) => r.featureId)}::text[],
          ${col((r) => r.works)}::int[], ${col((r) => r.ratedCount)}::int[],
          ${col((r) => r.ratingSum)}::int[])
          AS d(period, category, feature_type, feature_id, works, rated_count, rating_sum)`;
      await db.execute(sql`
        WITH changed AS (
          UPDATE user_feature_stats s SET
            works = greatest(s.works + d.works, 0),
            rated_count = greatest(s.rated_count + d.rated_count, 0),
            rating_sum = greatest(s.rating_sum + d.rating_sum, 0)
          FROM ${rows}
          WHERE s.user_id = ${userId} AND s.period = d.period AND s.feature_type = d.feature_type
            AND s.feature_id = d.feature_id AND s.category = d.category
          RETURNING 1
        )
        INSERT INTO user_feature_stats
          (user_id, period, feature_type, feature_id, category, works, rated_count, rating_sum)
        SELECT ${userId}, d.period, d.feature_type, d.feature_id, d.category,
          d.works, d.rated_count, d.rating_sum
        FROM ${rows}
        WHERE d.works > 0 AND d.rated_count >= 0 AND d.rating_sum >= 0 AND NOT EXISTS (
          SELECT 1 FROM user_feature_stats s
          WHERE s.user_id = ${userId} AND s.period = d.period AND s.feature_type = d.feature_type
            AND s.feature_id = d.feature_id AND s.category = d.category)
      `);
      if (part.some((row) => row.works < 0)) {
        await db.execute(sql`
          DELETE FROM user_feature_stats s USING ${rows}
          WHERE s.user_id = ${userId} AND s.period = d.period AND s.feature_type = d.feature_type
            AND s.feature_id = d.feature_id AND s.category = d.category AND s.works = 0
        `);
      }
    }

    for (const part of chunks([...delta.periods.values()])) {
      const col = (pick: (row: PeriodRow) => string | number) => sql.param(part.map(pick));
      const rows = sql`
        unnest(${col((r) => r.month)}::date[], ${col((r) => r.category)}::text[],
          ${col((r) => r.titles)}::int[], ${col((r) => r.parts)}::int[],
          ${col((r) => r.rewatches)}::int[], ${col((r) => r.minutes)}::int[])
          AS d(month, category, titles, parts, rewatches, minutes)`;
      await db.execute(sql`
        WITH changed AS (
          UPDATE user_period_stats s SET
            titles = greatest(s.titles + d.titles, 0),
            parts = greatest(s.parts + d.parts, 0),
            rewatches = least(greatest(s.rewatches + d.rewatches, 0), greatest(s.titles + d.titles, 0)),
            minutes = greatest(s.minutes + d.minutes, 0)
          FROM ${rows}
          WHERE s.user_id = ${userId} AND s.month = d.month AND s.category = d.category
          RETURNING 1
        )
        INSERT INTO user_period_stats (user_id, month, category, titles, parts, rewatches, minutes)
        SELECT ${userId}, d.month, d.category, d.titles, d.parts, d.rewatches, d.minutes
        FROM ${rows}
        WHERE d.titles >= 0 AND d.parts >= 0 AND d.rewatches BETWEEN 0 AND d.titles
          AND d.minutes >= 0 AND d.titles + d.parts > 0 AND NOT EXISTS (
            SELECT 1 FROM user_period_stats s
            WHERE s.user_id = ${userId} AND s.month = d.month AND s.category = d.category)
      `);
      await db.execute(sql`
        DELETE FROM user_period_stats s USING ${rows}
        WHERE s.user_id = ${userId} AND s.month = d.month AND s.category = d.category
          AND s.titles = 0 AND s.parts = 0 AND s.rewatches = 0 AND s.minutes = 0
      `);
    }

    const c = delta.counters;
    if (c.liked || c.watching || c.paused || c.dropped || c.backlog) {
      await db.execute(sql`
        INSERT INTO user_stats
          (user_id, liked_count, in_progress_count, paused_count, dropped_count, backlog_count)
        VALUES (${userId}, greatest(${c.liked}, 0), greatest(${c.watching}, 0),
          greatest(${c.paused}, 0), greatest(${c.dropped}, 0), greatest(${c.backlog}, 0))
        ON CONFLICT (user_id) DO UPDATE SET
          liked_count = greatest(user_stats.liked_count + ${c.liked}, 0),
          in_progress_count = greatest(user_stats.in_progress_count + ${c.watching}, 0),
          paused_count = greatest(user_stats.paused_count + ${c.paused}, 0),
          dropped_count = greatest(user_stats.dropped_count + ${c.dropped}, 0),
          backlog_count = greatest(user_stats.backlog_count + ${c.backlog}, 0)
      `);
    }

    // Whoever builds on these rows (the taste profile, Phase 13) learns they changed. The caller
    // holds the person's tracking lock, so a reader that takes it sees the rows and this stamp together.
    await db.execute(sql`UPDATE user_stats SET stats_changed_at = now() WHERE user_id = ${userId}`);
  },

  // ── Reconciliation ─────────────────────────────────────────────────────────

  /** People whose baseline is missing first, then those checked longest ago. */
  async dueForCheck(db: DbExecutor, limit: number): Promise<string[]> {
    const result = await db.execute<{ user_id: string }>(sql`
      SELECT user_id FROM user_stats
      ORDER BY stats_checked_at ASC NULLS FIRST, user_id
      LIMIT ${limit}
    `);
    return result.rows.map((row) => row.user_id);
  },

  /** Everyone who has a row, entry or backlog item for either of these works. */
  async trackersOf(db: DbExecutor, mediaIds: readonly string[]): Promise<string[]> {
    if (mediaIds.length === 0) return [];
    const ids = sql.param([...mediaIds]);
    const result = await db.execute<{ user_id: string }>(sql`
      SELECT user_id FROM user_media WHERE media_id = ANY(${ids}::uuid[])
      UNION SELECT user_id FROM diary_entries WHERE media_id = ANY(${ids}::uuid[])
      UNION SELECT user_id FROM backlog_items WHERE media_id = ANY(${ids}::uuid[])
    `);
    return result.rows.map((row) => row.user_id);
  },

  // ── Reads for the page ─────────────────────────────────────────────────────

  /** Years with something in them, newest first. */
  async years(db: DbExecutor, userId: string): Promise<string[]> {
    const result = await db.execute<{ period: string }>(sql`
      SELECT DISTINCT period FROM user_feature_stats
      WHERE user_id = ${userId} AND feature_type = 'total' AND period <> 'all'
      ORDER BY period DESC
    `);
    return result.rows.map((row) => row.period);
  },

  async totals(db: DbExecutor, userId: string, period: string): Promise<TotalRow[]> {
    const result = await db.execute<TotalRow>(sql`
      SELECT category, works, rated_count, rating_sum FROM user_feature_stats
      WHERE user_id = ${userId} AND period = ${period} AND feature_type = 'total'
    `);
    return result.rows;
  },

  /** Rating buckets 1–10 and their counts, over the categories asked for. */
  async histogram(
    db: DbExecutor,
    userId: string,
    period: string,
    category: StatsCategory | undefined,
  ): Promise<Array<{ bucket: number; works: number }>> {
    const result = await db.execute<{ bucket: string; works: number }>(sql`
      SELECT feature_id AS bucket, sum(works)::int AS works FROM user_feature_stats
      WHERE user_id = ${userId} AND period = ${period} AND feature_type = 'rating'
        ${category ? sql`AND category = ${category}` : sql``}
      GROUP BY feature_id
    `);
    return result.rows.map((row) => ({ bucket: Number(row.bucket), works: row.works }));
  },

  /** Every decade with something, oldest first. */
  async decades(
    db: DbExecutor,
    userId: string,
    period: string,
    category: StatsCategory | undefined,
  ): Promise<TopRow[]> {
    const result = await db.execute<TopRow>(sql`
      SELECT feature_type, feature_id, sum(works)::int AS works,
        sum(rated_count)::int AS rated_count, sum(rating_sum)::int AS rating_sum
      FROM user_feature_stats
      WHERE user_id = ${userId} AND period = ${period} AND feature_type = 'decade'
        ${category ? sql`AND category = ${category}` : sql``}
      GROUP BY feature_type, feature_id
      ORDER BY feature_id
    `);
    return result.rows;
  },

  /** The top `limit` of each list, over the categories asked for. */
  async top(
    db: DbExecutor,
    userId: string,
    period: string,
    options: {
      types: readonly StatsFeature[];
      category: StatsCategory | undefined;
      order: TopOrder;
      minRated: number;
      limit: number;
    },
  ): Promise<TopRow[]> {
    const average: SQL = sql`rating_sum::float8 / nullif(rated_count, 0)`;
    const order: SQL =
      options.order === 'rating'
        ? sql`${average} DESC, rated_count DESC, works DESC, feature_id`
        : options.order === 'count'
          ? sql`works DESC, ${average} DESC NULLS LAST, feature_id`
          : sql`works DESC, feature_id`;
    const result = await db.execute<TopRow>(sql`
      WITH agg AS (
        SELECT feature_type, feature_id, sum(works)::int AS works,
          sum(rated_count)::int AS rated_count, sum(rating_sum)::int AS rating_sum
        FROM user_feature_stats
        WHERE user_id = ${userId} AND period = ${period}
          AND feature_type = ANY(${sql.param([...options.types])}::text[])
          ${options.category ? sql`AND category = ${options.category}` : sql``}
        GROUP BY feature_type, feature_id
      ), ranked AS (
        SELECT agg.*, row_number() OVER (PARTITION BY feature_type ORDER BY ${order}) AS rn
        FROM agg
        ${options.order === 'rating' ? sql`WHERE rated_count >= ${options.minRated}` : sql``}
      )
      SELECT feature_type, feature_id, works, rated_count, rating_sum
      FROM ranked WHERE rn <= ${options.limit}
      ORDER BY feature_type, rn
    `);
    return result.rows;
  },

  /** Monthly rows for a year, or every month for all time. */
  async months(db: DbExecutor, userId: string, period: string): Promise<MonthRow[]> {
    const range =
      period === 'all'
        ? sql``
        : sql`AND month >= make_date(${Number(period)}, 1, 1)
              AND month < make_date(${Number(period) + 1}, 1, 1)`;
    const result = await db.execute<MonthRow>(sql`
      SELECT month::text AS month, category, titles, parts, rewatches, minutes
      FROM user_period_stats WHERE user_id = ${userId} ${range}
      ORDER BY month
    `);
    return result.rows;
  },

  async counters(db: DbExecutor, userId: string): Promise<Counters> {
    const result = await db.execute<Counters>(sql`
      SELECT liked_count AS liked, in_progress_count AS watching, paused_count AS paused,
        dropped_count AS dropped, backlog_count AS backlog
      FROM user_stats WHERE user_id = ${userId}
    `);
    return result.rows[0] ?? { liked: 0, watching: 0, paused: 0, dropped: 0, backlog: 0 };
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
};
