import { ACTIVITY_VERBS, FAVOURITE_CATEGORIES } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { media } from './catalog';
import { oneOf, primaryId, timestamptz } from './columns';

/**
 * Something a person did, as a pointer to its subject (ADR-033): the feed reads
 * what to show from the subject itself (the review, the list, the diary entry …),
 * so edits, deletions, visibility changes and moderation reach the feed at once.
 *
 * `entity_id` is the subject: a diary entry, a review, a list, the work (for a
 * rating) or the user followed. `scope` is the favourites category. `dedupe_key`
 * names the event, so retrying a request or repeating it folds into one row: a
 * rating a person changes, or a burst of additions to one list within a window,
 * keeps a single activity whose `bumped_at` moves to the latest change.
 * `bumped_at` is the sort key: it only ever increases, which is what keeps
 * keyset paging free of duplicates.
 */
export const activities = pgTable(
  'activities',
  {
    id: primaryId(),
    actorId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    verb: text().$type<(typeof ACTIVITY_VERBS)[number]>().notNull(),
    entityId: uuid().notNull(),
    /** The work, for activities about one (kind filters read it). */
    mediaId: uuid().references(() => media.id, { onDelete: 'restrict' }),
    scope: text().$type<(typeof FAVOURITE_CATEGORIES)[number]>(),
    dedupeKey: text().notNull(),
    likeCount: integer().notNull().default(0),
    createdAt: timestamptz().notNull().defaultNow(),
    bumpedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('activities_dedupe_key_uniq').on(t.dedupeKey),
    // One person's activity, newest first: the feed's per-followee probe and the profile's tab.
    index('activities_actor_idx').on(t.actorId, t.bumpedAt.desc(), t.id.desc()),
    // Removing an activity with its subject.
    index('activities_entity_idx').on(t.entityId),
    check('activities_verb_check', oneOf(t.verb, ACTIVITY_VERBS)),
    check(
      'activities_scope_check',
      sql`${t.scope} IS NULL OR ${oneOf(t.scope, FAVOURITE_CATEGORIES)}`,
    ),
    check(
      'activities_media_check',
      sql`(${t.verb} IN ('logged', 'rated', 'reviewed')) = (${t.mediaId} IS NOT NULL)`,
    ),
    check(
      'activities_scope_verb_check',
      sql`(${t.verb} = 'favourited') = (${t.scope} IS NOT NULL)`,
    ),
    check('activities_like_count_check', sql`${t.likeCount} >= 0`),
    check('activities_bumped_check', sql`${t.bumpedAt} >= ${t.createdAt}`),
  ],
);

export const activityLikes = pgTable(
  'activity_likes',
  {
    activityId: uuid()
      .notNull()
      .references(() => activities.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.activityId, t.userId] }),
    index('activity_likes_user_idx').on(t.userId, t.createdAt.desc()),
  ],
);

export type ActivityRow = typeof activities.$inferSelect;
