import { STATS_CAST_DEPTH, type StatsCategory, type StatsFeature } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';

/**
 * What a person's works contribute to their statistics (ADR-049/050).
 *
 * There is exactly one definition, the SQL below. A full recompute runs it over
 * all of a person's works; the incremental path runs it over the works a request
 * touched, before and after, and applies the difference. Because both are the same
 * query, "incremental equals recompute" holds by construction whenever the touched
 * set covers every work whose rows changed, which the equality test checks.
 *
 * A work's contribution depends only on that work's own rows (its `user_media`
 * row, its diary entries, its backlog item) and on the catalog, never on another
 * work of the person's, so contributions of disjoint sets of works simply add up.
 */

export type FeatureRow = {
  period: string;
  category: StatsCategory;
  featureType: StatsFeature;
  featureId: string;
  works: number;
  ratedCount: number;
  ratingSum: number;
};

export type PeriodRow = {
  /** `YYYY-MM-01`. */
  month: string;
  category: StatsCategory;
  titles: number;
  parts: number;
  rewatches: number;
  minutes: number;
};

/** The current-state counters of `user_stats`. */
export type Counters = {
  liked: number;
  watching: number;
  paused: number;
  dropped: number;
  backlog: number;
};

export type Contribution = {
  features: Map<string, FeatureRow>;
  periods: Map<string, PeriodRow>;
  counters: Counters;
};

export const featureKey = (
  row: Pick<FeatureRow, 'period' | 'category' | 'featureType' | 'featureId'>,
) => `${row.period}|${row.category}|${row.featureType}|${row.featureId}`;

export const periodKey = (row: Pick<PeriodRow, 'month' | 'category'>) =>
  `${row.month}|${row.category}`;

export const zeroCounters = (): Counters => ({
  liked: 0,
  watching: 0,
  paused: 0,
  dropped: 0,
  backlog: 0,
});

export const emptyContribution = (): Contribution => ({
  features: new Map(),
  periods: new Map(),
  counters: zeroCounters(),
});

const FEATURE_NUMBERS = ['works', 'ratedCount', 'ratingSum'] as const;
const PERIOD_NUMBERS = ['titles', 'parts', 'rewatches', 'minutes'] as const;
const COUNTER_NUMBERS = ['liked', 'watching', 'paused', 'dropped', 'backlog'] as const;

/** `a + sign * b`, entry by entry. Entries that end up all zero are dropped. */
export function combine(a: Contribution, b: Contribution, sign: 1 | -1): Contribution {
  const result = emptyContribution();
  const merge = <Row extends Record<string, unknown>>(
    into: Map<string, Row>,
    from: Map<string, Row>,
    numbers: readonly (keyof Row & string)[],
    factor: 1 | -1,
  ) => {
    for (const [key, row] of from) {
      const have = into.get(key);
      if (have) {
        for (const field of numbers) {
          (have[field] as number) += factor * (row[field] as number);
        }
      } else {
        const copy = { ...row };
        for (const field of numbers) (copy[field] as number) = factor * (row[field] as number);
        into.set(key, copy);
      }
    }
  };
  merge(result.features, a.features, FEATURE_NUMBERS, 1);
  merge(result.features, b.features, FEATURE_NUMBERS, sign);
  merge(result.periods, a.periods, PERIOD_NUMBERS, 1);
  merge(result.periods, b.periods, PERIOD_NUMBERS, sign);
  for (const field of COUNTER_NUMBERS) {
    result.counters[field] = a.counters[field] + sign * b.counters[field];
  }
  for (const [key, row] of result.features) {
    if (FEATURE_NUMBERS.every((field) => row[field] === 0)) result.features.delete(key);
  }
  for (const [key, row] of result.periods) {
    if (PERIOD_NUMBERS.every((field) => row[field] === 0)) result.periods.delete(key);
  }
  return result;
}

export const isEmptyContribution = (c: Contribution) =>
  c.features.size === 0 &&
  c.periods.size === 0 &&
  COUNTER_NUMBERS.every((field) => c.counters[field] === 0);

// ── The definition ───────────────────────────────────────────────────────────

const idsFilter = (column: string, mediaIds: readonly string[] | undefined): SQL =>
  mediaIds ? sql`AND ${sql.raw(column)} = ANY(${sql.param([...mediaIds])}::uuid[])` : sql``;

/**
 * The viewings of a person, each classified (ADR-049):
 *  - a diary entry is a viewing on its date;
 *  - a work with no diary entry that is completed, or rated, has one implicit viewing,
 *    on the day it was completed (else the day it was rated), UTC;
 *  - seasons never count; an episode belongs to its series and a track to its album,
 *    whose category (film, series, anime, album) it takes; works that are merged away
 *    or adult count for nothing.
 * Columns: the viewed work (`media_id`) and the film, series or album it belongs to
 * (`top_id`), its kind, the date, the repeat flag, and what is needed for minutes.
 */
function viewings(userId: string, mediaIds: readonly string[] | undefined): SQL {
  // Every catalog lookup below is a LATERAL subquery with OFFSET 0: it cannot be flattened, so
  // the planner probes the catalog by primary key once per row of the person's, instead of
  // choosing to scan the catalog (whose size the person's cost must not depend on).
  return sql`
    ev AS MATERIALIZED (
      SELECT d.media_id, d.consumed_on AS on_date, d.is_repeat
      FROM diary_entries d
      WHERE d.user_id = ${userId} ${idsFilter('d.media_id', mediaIds)}
      UNION ALL
      SELECT um.media_id,
        ((CASE WHEN um.status = 'completed' THEN um.status_changed_at ELSE um.rated_at END)
          AT TIME ZONE 'UTC')::date,
        false
      FROM user_media um
      WHERE um.user_id = ${userId} ${idsFilter('um.media_id', mediaIds)}
        AND (um.status = 'completed' OR um.rating IS NOT NULL)
        AND NOT EXISTS (
          SELECT 1 FROM diary_entries d
          WHERE d.user_id = um.user_id AND d.media_id = um.media_id)
    ), anime AS MATERIALIZED (
      SELECT id FROM genres WHERE slug = 'anime'
    ), c AS MATERIALIZED (
      SELECT e.media_id, e.on_date, e.is_repeat, x.kind, x.top_id, x.release_year,
        x.runtime_minutes, x.duration_ms, x.series_runtime, x.category
      FROM ev e
      CROSS JOIN LATERAL (
        SELECT m.kind, top.id AS top_id, top.release_year, m.runtime_minutes, m.duration_ms,
          top.runtime_minutes AS series_runtime,
          CASE
            WHEN top.kind = 'album' THEN 'album'
            WHEN EXISTS (
              SELECT 1 FROM media_genres mg
              WHERE mg.media_id = top.id AND mg.genre_id IN (SELECT id FROM anime)) THEN 'anime'
            ELSE top.kind
          END AS category
        FROM media m
        LEFT JOIN media p ON p.id = m.parent_id
        LEFT JOIN media gp ON gp.id = p.parent_id
        JOIN media top ON top.id = CASE m.kind
            WHEN 'episode' THEN gp.id WHEN 'track' THEN p.id ELSE m.id END
          AND top.merged_into_id IS NULL AND NOT top.is_adult
          AND top.kind IN ('film', 'series', 'album')
        WHERE m.id = e.media_id
          AND m.merged_into_id IS NULL AND NOT m.is_adult AND m.kind <> 'season'
        OFFSET 0
      ) x
    )`;
}

type FeatureSql = {
  period: string;
  category: StatsCategory;
  feature_type: StatsFeature;
  feature_id: string;
  works: number;
  rated_count: number;
  rating_sum: number;
};

type PeriodSql = {
  month: string;
  category: StatsCategory;
  titles: number;
  parts: number;
  rewatches: number;
  minutes: number;
};

type CountersSql = {
  liked: number;
  watching: number;
  paused: number;
  dropped: number;
  backlog: number;
};

async function featureRows(
  db: DbExecutor,
  userId: string,
  mediaIds: readonly string[] | undefined,
): Promise<FeatureRow[]> {
  const result = await db.execute<FeatureSql>(sql`
    WITH ${viewings(userId, mediaIds)},
    spans AS MATERIALIZED (
      -- each title once per period it was viewed in, and once for all time
      SELECT DISTINCT c.top_id, c.category, c.release_year, per.period
      FROM c CROSS JOIN LATERAL (VALUES ('all'), (to_char(c.on_date, 'YYYY'))) AS per(period)
      WHERE c.kind IN ('film', 'series', 'album')
    ), rated AS MATERIALIZED (
      SELECT s.*, r.rating
      FROM spans s
      LEFT JOIN LATERAL (
        SELECT um.rating FROM user_media um
        WHERE um.user_id = ${userId} AND um.media_id = s.top_id
        OFFSET 0
      ) r ON true
    ), f AS (
      SELECT period, category, 'total' AS feature_type, '' AS feature_id, rating FROM rated
      UNION ALL
      SELECT period, category, 'rating', ((rating + 9) / 10)::text, rating
      FROM rated WHERE rating IS NOT NULL
      UNION ALL
      SELECT r.period, r.category, g.type, g.id::text, r.rating
      FROM rated r
      CROSS JOIN LATERAL (
        SELECT mg.genre_id FROM media_genres mg WHERE mg.media_id = r.top_id OFFSET 0
      ) x
      JOIN genres g ON g.id = x.genre_id AND g.type IN ('genre', 'format')
      UNION ALL
      SELECT period, category, 'decade', ((release_year / 10) * 10)::text, rating
      FROM rated WHERE release_year IS NOT NULL
      UNION ALL
      SELECT r.period, r.category, x.feature_type, x.person_id::text, r.rating
      FROM rated r
      CROSS JOIN LATERAL (
        SELECT DISTINCT CASE cr.role WHEN 'cast' THEN 'actor' ELSE cr.role END AS feature_type,
          cr.person_id
        FROM media_credits cr
        JOIN people pe ON pe.id = cr.person_id AND pe.merged_into_id IS NULL
        WHERE cr.media_id = r.top_id
          AND (cr.role IN ('director', 'creator', 'artist')
               OR (cr.role = 'cast' AND cr.position < ${STATS_CAST_DEPTH}))
      ) x
    )
    SELECT period, category, feature_type, feature_id,
      count(*)::int AS works, count(rating)::int AS rated_count,
      coalesce(sum(rating), 0)::int AS rating_sum
    FROM f GROUP BY period, category, feature_type, feature_id
  `);
  return result.rows.map((row) => ({
    period: row.period,
    category: row.category,
    featureType: row.feature_type,
    featureId: row.feature_id,
    works: row.works,
    ratedCount: row.rated_count,
    ratingSum: row.rating_sum,
  }));
}

async function periodRows(
  db: DbExecutor,
  userId: string,
  mediaIds: readonly string[] | undefined,
): Promise<PeriodRow[]> {
  const result = await db.execute<PeriodSql>(sql`
    WITH ${viewings(userId, mediaIds)}
    SELECT date_trunc('month', c.on_date)::date::text AS month, c.category,
      count(*) FILTER (WHERE c.kind IN ('film', 'series', 'album'))::int AS titles,
      count(*) FILTER (WHERE c.kind IN ('episode', 'track'))::int AS parts,
      count(*) FILTER (WHERE c.is_repeat AND c.kind IN ('film', 'series', 'album'))::int AS rewatches,
      -- Minutes: a film its runtime, an episode its own (else its series' usual one), an album
      -- its duration (else its tracks'). Series, seasons and tracks add none: their episodes
      -- or album carry the time, so nothing is counted twice. Unknown runtimes count as zero.
      coalesce(sum(CASE c.kind
        WHEN 'film' THEN c.runtime_minutes
        WHEN 'episode' THEN coalesce(c.runtime_minutes, c.series_runtime)
        WHEN 'album' THEN coalesce(round(c.duration_ms / 60000.0)::int, (
          SELECT round(sum(t.duration_ms) / 60000.0)::int FROM media t WHERE t.parent_id = c.media_id))
        ELSE 0 END), 0)::int AS minutes
    FROM c GROUP BY 1, 2
  `);
  return result.rows.map((row) => ({ ...row }));
}

async function counterRow(
  db: DbExecutor,
  userId: string,
  mediaIds: readonly string[] | undefined,
): Promise<Counters> {
  const result = await db.execute<CountersSql>(sql`
    WITH u AS MATERIALIZED (
      SELECT um.status, um.liked, x.kind
      FROM user_media um
      CROSS JOIN LATERAL (
        SELECT m.kind FROM media m
        WHERE m.id = um.media_id AND m.merged_into_id IS NULL AND NOT m.is_adult
        OFFSET 0
      ) x
      WHERE um.user_id = ${userId} ${idsFilter('um.media_id', mediaIds)}
    ), b AS MATERIALIZED (
      SELECT 1 AS one
      FROM backlog_items bi
      CROSS JOIN LATERAL (
        SELECT 1 FROM media m
        WHERE m.id = bi.media_id AND m.merged_into_id IS NULL AND NOT m.is_adult
        OFFSET 0
      ) x
      WHERE bi.user_id = ${userId} ${idsFilter('bi.media_id', mediaIds)}
    )
    SELECT
      (SELECT count(*) FILTER (WHERE liked) FROM u)::int AS liked,
      (SELECT count(*) FILTER (WHERE kind = 'series' AND status = 'in_progress') FROM u)::int AS watching,
      (SELECT count(*) FILTER (WHERE kind = 'series' AND status = 'paused') FROM u)::int AS paused,
      (SELECT count(*) FILTER (WHERE kind = 'series' AND status = 'dropped') FROM u)::int AS dropped,
      (SELECT count(*) FROM b)::int AS backlog
  `);
  return { ...result.rows[0]! };
}

/**
 * What these works of the person contribute (or all their works when `mediaIds`
 * is omitted).
 */
export async function contributionOf(
  db: DbExecutor,
  userId: string,
  mediaIds?: readonly string[],
): Promise<Contribution> {
  const result = emptyContribution();
  if (mediaIds && mediaIds.length === 0) return result;
  const [features, periods, counters] = [
    await featureRows(db, userId, mediaIds),
    await periodRows(db, userId, mediaIds),
    await counterRow(db, userId, mediaIds),
  ];
  for (const row of features) result.features.set(featureKey(row), row);
  for (const row of periods) result.periods.set(periodKey(row), row);
  result.counters = counters;
  return result;
}
