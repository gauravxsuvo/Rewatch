import {
  MOOD_VOTE_PRIOR,
  RECOMMENDATION_FEEDBACK,
  RECOMMENDATION_SOURCES,
  STATS_CATEGORIES,
  type RecommendationFeedback,
  type RelationType,
  type StatsCategory,
  type TasteType,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { genres, media } from './catalog';
import { oneOf, timestamptz } from './columns';

/**
 * A reason as it is stored: facts about the work and the person's own history, by id (the names,
 * pictures and the people behind a pick are looked up when it is read).
 */
export type StoredReason =
  | { type: 'trait'; trait: { type: TasteType; id: string } }
  | {
      type: 'related';
      relation: RelationType;
      role: 'pick_is' | 'loved_is';
      mediaId: string;
      /** The person's rating of the work they loved (10–100); null for a like. */
      rating: number | null;
    };

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/**
 * How strongly a work feels like a mood (ADR-062): `derived` is what its genres suggest (written
 * by the hourly `moods.refresh` job from the curated map in `@rewatch/contracts`), `votes` how
 * many people tagged it (kept by the voting path and repaired by the same job), and `score` the
 * two combined: `1 - (1 - derived)(1 - votes / (votes + prior))`, so each can raise it and neither
 * can lower it. A work is in a mood from `MOOD_MIN_SCORE`. Rows with neither are deleted.
 */
export const mediaMoods = pgTable(
  'media_moods',
  {
    mediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    moodId: smallint()
      .notNull()
      .references(() => genres.id, { onDelete: 'cascade' }),
    derived: real().notNull().default(0),
    votes: integer().notNull().default(0),
    score: real()
      .notNull()
      .generatedAlwaysAs(
        sql`1 - (1 - derived) * (1 - votes::real / (votes + ${sql.raw(String(MOOD_VOTE_PRIOR))}))`,
      ),
    updatedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.mediaId, t.moodId] }),
    // A mood's works, strongest first.
    index('media_moods_mood_idx').on(t.moodId, t.score.desc(), t.mediaId.desc()),
    check('media_moods_derived_check', sql`${t.derived} >= 0 AND ${t.derived} <= 1`),
    check('media_moods_votes_check', sql`${t.votes} >= 0`),
    check('media_moods_not_empty_check', sql`${t.derived} > 0 OR ${t.votes} > 0`),
  ],
);

/**
 * A person's tag: "this work feels like that". One per person, work and mood; only people who
 * rated, liked or finished the work may tag it, at most `MOOD_VOTES_PER_WORK` moods each. Catalog
 * rows are merged or hidden, never deleted, so the work reference restricts (as for tracking).
 */
export const mediaTagVotes = pgTable(
  'media_tag_votes',
  {
    mediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'restrict' }),
    moodId: smallint()
      .notNull()
      .references(() => genres.id, { onDelete: 'cascade' }),
    userId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.mediaId, t.moodId, t.userId] }),
    // A person's votes on a work (the limit and the "mine" marks), and what an erased account leaves.
    index('media_tag_votes_user_idx').on(t.userId, t.mediaId),
  ],
);

/**
 * The picks worked out for a person (ADR-063): a cache the For You page reads, with eligibility
 * (not seen, not hidden, still listed) applied again at read time. `reasons` holds only what
 * is about the work and the person's own history; the people behind a pick are looked up when
 * it is read.
 */
export const recommendations = pgTable(
  'recommendations',
  {
    userId: userRef(),
    mediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    category: text().$type<StatsCategory>().notNull(),
    score: real().notNull(),
    sources: text().array().notNull(),
    reasons: jsonb().$type<StoredReason[]>().notNull().default([]),
    computedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.mediaId] }),
    index('recommendations_user_score_idx').on(t.userId, t.score.desc(), t.mediaId.desc()),
    index('recommendations_user_category_idx').on(
      t.userId,
      t.category,
      t.score.desc(),
      t.mediaId.desc(),
    ),
    index('recommendations_computed_idx').on(t.computedAt),
    check('recommendations_category_check', oneOf(t.category, STATS_CATEGORIES)),
    check('recommendations_score_check', sql`${t.score} > 0`),
    check(
      'recommendations_sources_check',
      sql`cardinality(${t.sources}) > 0 AND ${t.sources} <@ ARRAY[${sql.raw(
        RECOMMENDATION_SOURCES.map((source) => `'${source}'`).join(', '),
      )}]::text[]`,
    ),
    check('recommendations_reasons_check', sql`jsonb_typeof(${t.reasons}) = 'array'`),
  ],
);

/**
 * What a person said about a pick: not now, not for me, or already seen. The work never comes
 * back as a pick. Private to the person; removed with the account.
 */
export const recommendationFeedback = pgTable(
  'recommendation_feedback',
  {
    userId: userRef(),
    mediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'restrict' }),
    feedback: text().$type<RecommendationFeedback>().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.mediaId] }),
    index('recommendation_feedback_media_idx').on(t.mediaId),
    index('recommendation_feedback_user_idx').on(t.userId, t.createdAt.desc()),
    check('recommendation_feedback_check', oneOf(t.feedback, RECOMMENDATION_FEEDBACK)),
  ],
);
