import { TASTE_TYPES, type TasteType } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { oneOf, timestamptz } from './columns';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/**
 * One person's taste profile as last worked out (Phase 13, ADR-057): how many titles it is
 * read from, their mean rating, and when. The traits are in `user_taste_features`. A row
 * exists from a person's first profile; `matches_computed_at` is when their list of
 * people with a similar taste was last refreshed.
 */
export const userTaste = pgTable(
  'user_taste',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    computedAt: timestamptz().notNull().defaultNow(),
    /** Distinct films, series and albums the profile is read from, and how many are rated. */
    titles: integer().notNull(),
    rated: integer().notNull(),
    /** Mean of the ratings (10–100); null when they have rated nothing. */
    ratingMean: real(),
    matchesComputedAt: timestamptz(),
    /** When the person's picks (For You) were last worked out. */
    recsComputedAt: timestamptz(),
  },
  (t) => [
    index('user_taste_computed_idx').on(t.computedAt),
    check(
      'user_taste_counts_check',
      sql`${t.titles} >= 0 AND ${t.rated} BETWEEN 0 AND ${t.titles}`,
    ),
    check(
      'user_taste_mean_check',
      sql`(${t.ratingMean} IS NULL) = (${t.rated} = 0) AND (${t.ratingMean} IS NULL OR ${t.ratingMean} BETWEEN 1 AND 100)`,
    ),
  ],
);

/**
 * The traits of a person's taste: `feature_id` is a genre id, a person id, a decade (`1990`)
 * or a kind (`film`). `weight` is relative within its type (the weights of one type have unit
 * length, so the cosine of two people is a dot product); `works`, `rated_count` and
 * `rating_sum` are the figures it was worked out from. The strongest traits only
 * (`TASTE_TRAIT_LIMITS`). Replaced as a whole by `taste.refresh`.
 */
export const userTasteFeatures = pgTable(
  'user_taste_features',
  {
    userId: userRef(),
    featureType: text().$type<TasteType>().notNull(),
    featureId: text().notNull(),
    weight: real().notNull(),
    works: integer().notNull(),
    ratedCount: integer().notNull(),
    ratingSum: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.featureType, t.featureId] }),
    // Who else leans towards this: the way into "people with your taste".
    index('user_taste_features_feature_idx').on(t.featureType, t.featureId, t.weight.desc()),
    check('user_taste_features_type_check', oneOf(t.featureType, TASTE_TYPES)),
    check('user_taste_features_weight_check', sql`${t.weight} > 0 AND ${t.weight} <= 1.0001`),
    check(
      'user_taste_features_counts_check',
      sql`${t.works} > 0 AND ${t.ratedCount} BETWEEN 0 AND ${t.works}
        AND ${t.ratingSum} BETWEEN 0 AND 100 * ${t.ratedCount}`,
    ),
  ],
);

/**
 * How many people have each trait (the document frequency behind a trait's rarity), counted
 * from `user_taste_features` by the nightly job. A trait nobody has is simply absent.
 */
export const tasteFeatureDf = pgTable(
  'taste_feature_df',
  {
    featureType: text().$type<TasteType>().notNull(),
    featureId: text().notNull(),
    people: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.featureType, t.featureId] }),
    check('taste_feature_df_type_check', oneOf(t.featureType, TASTE_TYPES)),
    check('taste_feature_df_people_check', sql`${t.people} > 0`),
  ],
);

/**
 * The score of two people, stored once for the pair with `user_a < user_b` (a match is
 * symmetric). A cache that lists read: the match page always works the pair out afresh.
 * Both ends cascade with their accounts.
 */
export const tasteMatches = pgTable(
  'taste_matches',
  {
    userA: userRef(),
    userB: userRef(),
    score: smallint().notNull(),
    confidence: real().notNull(),
    coRated: integer().notNull(),
    lovedTogether: integer().notNull(),
    computedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userA, t.userB] }),
    index('taste_matches_a_idx').on(t.userA, t.score.desc(), t.userB),
    index('taste_matches_b_idx').on(t.userB, t.score.desc(), t.userA),
    index('taste_matches_computed_idx').on(t.computedAt),
    check('taste_matches_order_check', sql`${t.userA} < ${t.userB}`),
    check('taste_matches_score_check', sql`${t.score} BETWEEN 0 AND 100`),
    check('taste_matches_confidence_check', sql`${t.confidence} BETWEEN 0 AND 1.0001`),
    check('taste_matches_counts_check', sql`${t.coRated} >= 0 AND ${t.lovedTogether} >= 0`),
  ],
);
