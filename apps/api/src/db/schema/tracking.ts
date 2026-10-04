import {
  BACKLOG_NOTE_MAX,
  DIARY_NOTE_MAX,
  DIARY_SOURCES,
  RATING_BUCKETS,
  TRACK_STATUSES,
  type DiarySource,
  type TrackStatus,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  doublePrecision,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { media } from './catalog';
import { oneOf, primaryId, timestamps, timestamptz } from './columns';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/** Catalog rows are merged or hidden, never deleted (as for favourites). */
const mediaRef = () =>
  uuid()
    .notNull()
    .references(() => media.id, { onDelete: 'restrict' });

/**
 * A user's current relationship with one work: status, rating, like. Rows with
 * nothing in them are deleted, not kept. For series and seasons `progress_count`
 * is the number of aired episodes watched (maintained by the roll-up).
 * A trigger in migration `0004_tracking.sql` checks `status` against
 * `media_kinds.allowed_statuses`.
 */
export const userMedia = pgTable(
  'user_media',
  {
    userId: userRef(),
    mediaId: mediaRef(),
    status: text().$type<TrackStatus>(),
    /** 10–100 in steps of 10 (ADR-008); the database accepts any 1–100 for finer scales later. */
    rating: smallint(),
    liked: boolean().notNull().default(false),
    /** Times completed: 1 on first completion, +1 per logged rewatch. */
    completionCount: integer().notNull().default(0),
    progressCount: integer().notNull().default(0),
    firstCompletedOn: date(),
    lastCompletedOn: date(),
    ratedAt: timestamptz(),
    statusChangedAt: timestamptz(),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.mediaId] }),
    index('user_media_media_idx').on(t.mediaId),
    index('user_media_user_idx').on(t.userId, t.updatedAt.desc()),
    index('user_media_rated_idx')
      .on(t.userId, t.ratedAt.desc(), t.mediaId.desc())
      .where(sql`${t.rating} IS NOT NULL`),
    index('user_media_rating_idx')
      .on(t.userId, t.rating.desc(), t.ratedAt.desc(), t.mediaId.desc())
      .where(sql`${t.rating} IS NOT NULL`),
    // Ratings across everyone in a time window (trending).
    index('user_media_rated_at_idx')
      .on(t.ratedAt.desc())
      .where(sql`${t.rating} IS NOT NULL`),
    check('user_media_status_check', oneOf(t.status, TRACK_STATUSES)),
    check('user_media_rating_check', sql`${t.rating} BETWEEN 1 AND 100`),
    check(
      'user_media_not_empty_check',
      sql`${t.status} IS NOT NULL OR ${t.rating} IS NOT NULL OR ${t.liked}`,
    ),
    check('user_media_rated_at_check', sql`(${t.rating} IS NULL) = (${t.ratedAt} IS NULL)`),
    check(
      'user_media_status_changed_at_check',
      sql`(${t.status} IS NULL) = (${t.statusChangedAt} IS NULL)`,
    ),
    check('user_media_counts_check', sql`${t.completionCount} >= 0 AND ${t.progressCount} >= 0`),
  ],
);

/** Each occasion of watching or listening. History: clearing a work's status never deletes it. */
export const diaryEntries = pgTable(
  'diary_entries',
  {
    id: primaryId(),
    userId: userRef(),
    mediaId: mediaRef(),
    consumedOn: date().notNull(),
    isRepeat: boolean().notNull().default(false),
    /** The rating at the time (a snapshot; the current rating lives in `user_media`). */
    rating: smallint(),
    liked: boolean().notNull().default(false),
    note: text(),
    source: text().$type<DiarySource>().notNull().default('manual'),
    ...timestamps(),
  },
  (t) => [
    index('diary_entries_user_idx').on(t.userId, t.consumedOn.desc(), t.id.desc()),
    index('diary_entries_user_media_idx').on(t.userId, t.mediaId, t.consumedOn),
    index('diary_entries_media_idx').on(t.mediaId, t.createdAt.desc()),
    // Logs across everyone in a time window (trending); imports are history, not news.
    index('diary_entries_created_idx')
      .on(t.createdAt.desc())
      .where(sql`${t.source} <> 'import'`),
    check('diary_entries_rating_check', sql`${t.rating} BETWEEN 1 AND 100`),
    check(
      'diary_entries_note_check',
      sql`char_length(${t.note}) BETWEEN 1 AND ${sql.raw(String(DIARY_NOTE_MAX))}`,
    ),
    check('diary_entries_source_check', oneOf(t.source, DIARY_SOURCES)),
    check('diary_entries_date_check', sql`${t.consumedOn} >= DATE '1900-01-01'`),
  ],
);

/**
 * "Want to watch / listen", in the user's own order. `position` is a
 * fractional-index key (ADR-016) compared bytewise: the column is `COLLATE "C"`
 * (set in migration `0004_tracking.sql`), so `ORDER BY position` is the order.
 */
export const backlogItems = pgTable(
  'backlog_items',
  {
    userId: userRef(),
    mediaId: mediaRef(),
    position: text().notNull(),
    note: text(),
    addedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.mediaId] }),
    index('backlog_items_position_idx').on(t.userId, t.position),
    index('backlog_items_added_idx').on(t.userId, t.addedAt.desc(), t.mediaId.desc()),
    index('backlog_items_media_idx').on(t.mediaId),
    index('backlog_items_added_at_idx').on(t.addedAt.desc()),
    check('backlog_items_position_check', sql`${t.position} ~ '^[0-9A-Za-z]{1,64}$'`),
    check(
      'backlog_items_note_check',
      sql`char_length(${t.note}) BETWEEN 1 AND ${sql.raw(String(BACKLOG_NOTE_MAX))}`,
    ),
  ],
);

/**
 * Denormalised aggregates per work, changed in the same transaction as the
 * user-level change (atomic deltas) and repaired nightly by `tracking.reconcile`.
 * `review_count` belongs to the reviews module; later phases add list and
 * favourite counts and popularity scores.
 */
export const mediaStats = pgTable(
  'media_stats',
  {
    mediaId: uuid()
      .primaryKey()
      .references(() => media.id, { onDelete: 'cascade' }),
    ratingCount: integer().notNull().default(0),
    ratingSum: bigint({ mode: 'number' }).notNull().default(0),
    /** `RATING_BUCKETS` counts; index 0 is half a star. */
    ratingHistogram: integer()
      .array()
      .notNull()
      .default(sql`ARRAY[0,0,0,0,0,0,0,0,0,0]`),
    completedCount: integer().notNull().default(0),
    inProgressCount: integer().notNull().default(0),
    backlogCount: integer().notNull().default(0),
    likeCount: integer().notNull().default(0),
    /** Reviews for the work; kept by the reviews module (atomic deltas) and its nightly job. */
    reviewCount: integer().notNull().default(0),
    /**
     * Scores for Explore and Browse, written by the hourly `discovery.scores` job
     * (never by the tracking path, which stays cheap): `popularity_score` is the
     * weighted engagement, `acclaim_score` the Bayesian average rating (0–100, eight
     * votes of prior at 70), `gem_score` acclaim minus a popularity penalty,
     * `trending_score` recent events with a three-day half-life (ADR-046).
     */
    popularityScore: integer().notNull().default(0),
    // Double precision: these are keyset-paging keys and must survive a round trip through JSON.
    acclaimScore: doublePrecision().notNull().default(70),
    gemScore: doublePrecision().notNull().default(0),
    trendingScore: doublePrecision().notNull().default(0),
    scoredAt: timestamptz(),
    updatedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index('media_stats_popularity_idx').on(t.popularityScore.desc(), t.mediaId.desc()),
    index('media_stats_acclaim_idx')
      .on(t.acclaimScore.desc(), t.mediaId.desc())
      .where(sql`${t.ratingCount} >= 3`),
    index('media_stats_gem_idx')
      .on(t.gemScore.desc(), t.mediaId.desc())
      .where(sql`${t.ratingCount} >= 3 AND ${t.acclaimScore} >= 70`),
    index('media_stats_trending_idx')
      .on(t.trendingScore.desc(), t.mediaId.desc())
      .where(sql`${t.trendingScore} > 0`),
    check(
      'media_stats_counts_check',
      sql`${t.ratingCount} >= 0 AND ${t.ratingSum} >= 0 AND ${t.completedCount} >= 0
        AND ${t.inProgressCount} >= 0 AND ${t.backlogCount} >= 0 AND ${t.likeCount} >= 0
        AND ${t.reviewCount} >= 0`,
    ),
    check(
      'media_stats_histogram_check',
      sql`array_length(${t.ratingHistogram}, 1) = ${sql.raw(String(RATING_BUCKETS))}`,
    ),
  ],
);

export type UserMediaRow = typeof userMedia.$inferSelect;
