import { COMMENT_BODY_MAX, REVIEW_BODY_MAX } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { media } from './catalog';
import { MODERATION_STATES, oneOf, primaryId, timestamps, timestamptz, tsvector } from './columns';
import { discussions } from './discussions';
import { lists } from './lists';
import { diaryEntries } from './tracking';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/**
 * A long-form take on one work, one per person (ADR-027). The rating is a
 * snapshot of the author's rating when the review was saved. Deleting keeps
 * the row (`deleted_at`) but erases the text (`body = ''`); a nightly job
 * removes old tombstones. Spoiler scope: `contains_spoilers`, and for series
 * and seasons `spoiler_through_media_id` (a season or episode), checked by the
 * service.
 */
export const reviews = pgTable(
  'reviews',
  {
    id: primaryId(),
    userId: userRef(),
    mediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'restrict' }),
    diaryEntryId: uuid().references(() => diaryEntries.id, { onDelete: 'set null' }),
    body: text().notNull(),
    rating: smallint(),
    containsSpoilers: boolean().notNull().default(false),
    spoilerThroughMediaId: uuid().references(() => media.id, { onDelete: 'restrict' }),
    likeCount: integer().notNull().default(0),
    commentCount: integer().notNull().default(0),
    moderationState: text()
      .$type<(typeof MODERATION_STATES)[number]>()
      .notNull()
      .default('visible'),
    /** Accent- and case-insensitive; only reviews without spoilers are ever searched. */
    searchVector: tsvector()
      .notNull()
      .generatedAlwaysAs(sql.raw(`to_tsvector('simple', immutable_unaccent(body))`)),
    publishedAt: timestamptz().notNull().defaultNow(),
    editedAt: timestamptz(),
    deletedAt: timestamptz(),
    ...timestamps(),
  },
  (t) => {
    const live = sql`${t.deletedAt} IS NULL AND ${t.moderationState} = 'visible'`;
    return [
      // Search never sees a spoiler: the index does not even hold those reviews.
      index('reviews_search_vector_idx')
        .using('gin', t.searchVector)
        .where(sql`${live} AND NOT ${t.containsSpoilers}`),
      // What was published lately, across all works (Explore, trending).
      index('reviews_published_idx').on(t.publishedAt.desc(), t.id.desc()).where(live),
      // One live review per person per work; a deleted one does not block a new one.
      uniqueIndex('reviews_user_media_uniq')
        .on(t.userId, t.mediaId)
        .where(sql`${t.deletedAt} IS NULL`),
      index('reviews_media_recent_idx')
        .on(t.mediaId, t.publishedAt.desc(), t.id.desc())
        .where(live),
      index('reviews_media_popular_idx')
        .on(t.mediaId, t.likeCount.desc(), t.publishedAt.desc(), t.id.desc())
        .where(live),
      index('reviews_user_idx').on(t.userId, t.publishedAt.desc(), t.id.desc()).where(live),
      index('reviews_diary_entry_idx')
        .on(t.diaryEntryId)
        .where(sql`${t.diaryEntryId} IS NOT NULL`),
      index('reviews_deleted_idx')
        .on(t.deletedAt)
        .where(sql`${t.deletedAt} IS NOT NULL`),
      // What moderators acted on: a handful of rows, listed and counted without a scan.
      index('reviews_moderated_idx')
        .on(t.id)
        .where(sql`${t.moderationState} <> 'visible'`),
      check('reviews_moderation_check', oneOf(t.moderationState, MODERATION_STATES)),
      check('reviews_rating_check', sql`${t.rating} BETWEEN 1 AND 100`),
      check(
        'reviews_body_check',
        sql`char_length(${t.body}) <= ${sql.raw(String(REVIEW_BODY_MAX))}
          AND (${t.deletedAt} IS NOT NULL OR char_length(${t.body}) >= 1)`,
      ),
      check('reviews_counts_check', sql`${t.likeCount} >= 0 AND ${t.commentCount} >= 0`),
      check(
        'reviews_spoiler_scope_check',
        sql`${t.spoilerThroughMediaId} IS NULL OR ${t.containsSpoilers}`,
      ),
    ];
  },
);

export const reviewLikes = pgTable(
  'review_likes',
  {
    reviewId: uuid()
      .notNull()
      .references(() => reviews.id, { onDelete: 'cascade' }),
    userId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.reviewId, t.userId] }),
    index('review_likes_user_idx').on(t.userId, t.createdAt.desc()),
  ],
);

/**
 * Comments on a review, a list or a discussion (exactly one of `review_id`, `list_id`
 * and `discussion_id`), one level of replies (`parent_id` is a top-level comment of
 * the same review, list or discussion: a trigger, rewritten in `0015_discussions.sql`,
 * checks it). A deleted
 * comment keeps its row with an empty body so replies keep their place.
 */
export const comments = pgTable(
  'comments',
  {
    id: primaryId(),
    authorId: userRef(),
    reviewId: uuid().references(() => reviews.id, { onDelete: 'cascade' }),
    listId: uuid().references(() => lists.id, { onDelete: 'cascade' }),
    discussionId: uuid().references(() => discussions.id, { onDelete: 'cascade' }),
    parentId: uuid(),
    body: text().notNull(),
    likeCount: integer().notNull().default(0),
    moderationState: text()
      .$type<(typeof MODERATION_STATES)[number]>()
      .notNull()
      .default('visible'),
    editedAt: timestamptz(),
    deletedAt: timestamptz(),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      columns: [t.parentId],
      foreignColumns: [t.id],
      name: 'comments_parent_id_comments_id_fk',
    }).onDelete('cascade'),
    index('comments_review_idx')
      .on(t.reviewId, t.createdAt, t.id)
      .where(sql`${t.parentId} IS NULL AND ${t.reviewId} IS NOT NULL`),
    index('comments_list_idx')
      .on(t.listId, t.createdAt, t.id)
      .where(sql`${t.parentId} IS NULL AND ${t.listId} IS NOT NULL`),
    index('comments_discussion_idx')
      .on(t.discussionId, t.createdAt, t.id)
      .where(sql`${t.parentId} IS NULL AND ${t.discussionId} IS NOT NULL`),
    index('comments_replies_idx')
      .on(t.parentId, t.createdAt, t.id)
      .where(sql`${t.parentId} IS NOT NULL`),
    index('comments_author_idx').on(t.authorId),
    index('comments_deleted_idx')
      .on(t.deletedAt)
      .where(sql`${t.deletedAt} IS NOT NULL`),
    index('comments_moderated_idx')
      .on(t.id)
      .where(sql`${t.moderationState} <> 'visible'`),
    check('comments_moderation_check', oneOf(t.moderationState, MODERATION_STATES)),
    check(
      'comments_body_check',
      sql`char_length(${t.body}) <= ${sql.raw(String(COMMENT_BODY_MAX))}
        AND (${t.deletedAt} IS NOT NULL OR char_length(${t.body}) >= 1)`,
    ),
    check('comments_like_count_check', sql`${t.likeCount} >= 0`),
    check(
      'comments_subject_check',
      sql`num_nonnulls(${t.reviewId}, ${t.listId}, ${t.discussionId}) = 1`,
    ),
  ],
);

export const commentLikes = pgTable(
  'comment_likes',
  {
    commentId: uuid()
      .notNull()
      .references(() => comments.id, { onDelete: 'cascade' }),
    userId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.commentId, t.userId] }),
    index('comment_likes_user_idx').on(t.userId, t.createdAt.desc()),
  ],
);

export type ReviewRow = typeof reviews.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
