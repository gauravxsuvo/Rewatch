import {
  STATS_CATEGORIES,
  STATS_FEATURES,
  type StatsCategory,
  type StatsFeature,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import { check, date, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { oneOf } from './columns';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/**
 * One person's figures, precomputed (Phase 12, ADR-049/050). A row says: in this
 * `period` (`all` or a year), in this `category`, this many distinct works have
 * this feature, and their ratings add up to this. `feature_id` is a genre id, a
 * person id, a decade (`1990`), a rating bucket (`1`–`10`) or empty (`total`).
 * Rows are kept by `StatsTracker` (atomic deltas under the person's tracking
 * lock) and rebuilt by `statistics.reconcile`; a row at zero is deleted.
 * The key puts the feature before the category so one list is one range scan.
 */
export const userFeatureStats = pgTable(
  'user_feature_stats',
  {
    userId: userRef(),
    period: text().notNull(),
    featureType: text().$type<StatsFeature>().notNull(),
    featureId: text().notNull(),
    category: text().$type<StatsCategory>().notNull(),
    works: integer().notNull().default(0),
    /** Works of these that the person rated, and the sum of those ratings (10–100 each). */
    ratedCount: integer().notNull().default(0),
    ratingSum: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({
      columns: [t.userId, t.period, t.featureType, t.featureId, t.category],
    }),
    check('user_feature_stats_period_check', sql`${t.period} ~ '^(all|[0-9]{4})$'`),
    check('user_feature_stats_feature_check', oneOf(t.featureType, STATS_FEATURES)),
    check('user_feature_stats_category_check', oneOf(t.category, STATS_CATEGORIES)),
    check(
      'user_feature_stats_counts_check',
      sql`${t.works} >= 0 AND ${t.ratedCount} BETWEEN 0 AND ${t.works}
        AND ${t.ratingSum} BETWEEN 0 AND 100 * ${t.ratedCount}`,
    ),
  ],
);

/**
 * Viewings by month and category: `titles` (films, series and albums), `parts`
 * (episodes and tracks), how many titles were repeats, and the minutes watched or
 * listened to. A year's chart is its months; the all-time chart sums them by year.
 */
export const userPeriodStats = pgTable(
  'user_period_stats',
  {
    userId: userRef(),
    /** The first day of the month (UTC). */
    month: date().notNull(),
    category: text().$type<StatsCategory>().notNull(),
    titles: integer().notNull().default(0),
    parts: integer().notNull().default(0),
    rewatches: integer().notNull().default(0),
    minutes: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.month, t.category] }),
    check('user_period_stats_month_check', sql`extract(day FROM ${t.month}) = 1`),
    check('user_period_stats_category_check', oneOf(t.category, STATS_CATEGORIES)),
    check(
      'user_period_stats_counts_check',
      sql`${t.titles} >= 0 AND ${t.parts} >= 0 AND ${t.rewatches} BETWEEN 0 AND ${t.titles}
        AND ${t.minutes} >= 0`,
    ),
  ],
);
