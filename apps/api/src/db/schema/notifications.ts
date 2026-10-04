import {
  NOTIFICATION_ENTITY_TYPES,
  NOTIFICATION_TYPES,
  OPTIONAL_NOTIFICATION_TYPES,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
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
import { oneOf, primaryId, timestamptz } from './columns';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/**
 * Something that happened to `recipient_id`, as a pointer to its subject
 * (ADR-036): what a notification says, whether it still exists and whether the
 * recipient may see it are read from the subject and the people involved when it
 * is read, so a deleted review, an unfollow, a block or a mute takes effect at
 * once. The people are in `notification_actors`; `actor_count` is a counter of
 * them (a viral review can have thousands).
 *
 * Two kinds of row, told apart by which key is set:
 *  - grouped (`group_key`): events of one kind about one subject fold into one
 *    notification while it is unread ("Ann and 4 others liked your review");
 *    once it is read, the next event starts a new one;
 *  - single (`dedupe_key`): one per event, and repeating the event (editing a
 *    comment that mentions someone) cannot notify twice.
 * `bumped_at` is the sort key and only ever increases, which keeps keyset
 * paging free of duplicates.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: primaryId(),
    recipientId: userRef(),
    type: text().$type<(typeof NOTIFICATION_TYPES)[number]>().notNull(),
    /** What `entity_id` is: a user, review, list, comment, activity or a moderator's decision. */
    entityType: text().$type<(typeof NOTIFICATION_ENTITY_TYPES)[number]>().notNull(),
    /** The subject. Not a foreign key (it points at different tables by type). */
    entityId: uuid().notNull(),
    groupKey: text(),
    dedupeKey: text(),
    actorCount: integer().notNull().default(0),
    readAt: timestamptz(),
    createdAt: timestamptz().notNull().defaultNow(),
    bumpedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    // The notification centre, newest first.
    index('notifications_recipient_idx').on(t.recipientId, t.bumpedAt.desc(), t.id.desc()),
    // The unread badge and the "unread only" filter.
    index('notifications_unread_idx')
      .on(t.recipientId, t.bumpedAt.desc(), t.id.desc())
      .where(sql`${t.readAt} IS NULL`),
    // An unread group is open for new people; a read one is closed.
    uniqueIndex('notifications_group_uniq')
      .on(t.recipientId, t.groupKey)
      .where(sql`${t.readAt} IS NULL AND ${t.groupKey} IS NOT NULL`),
    uniqueIndex('notifications_dedupe_uniq')
      .on(t.recipientId, t.dedupeKey)
      .where(sql`${t.dedupeKey} IS NOT NULL`),
    // Retracting a person (an unlike) and removing a notification with its subject.
    index('notifications_entity_idx').on(t.entityId),
    check('notifications_type_check', oneOf(t.type, NOTIFICATION_TYPES)),
    check('notifications_entity_type_check', oneOf(t.entityType, NOTIFICATION_ENTITY_TYPES)),
    check(
      'notifications_type_entity_check',
      sql`(CASE ${t.type}
        WHEN 'follow' THEN ${t.entityType} = 'user'
        WHEN 'follow_request' THEN ${t.entityType} = 'user'
        WHEN 'follow_accepted' THEN ${t.entityType} = 'user'
        WHEN 'review_like' THEN ${t.entityType} = 'review'
        WHEN 'list_like' THEN ${t.entityType} = 'list'
        WHEN 'list_save' THEN ${t.entityType} = 'list'
        WHEN 'comment_like' THEN ${t.entityType} = 'comment'
        WHEN 'activity_like' THEN ${t.entityType} = 'activity'
        WHEN 'comment' THEN ${t.entityType} = 'comment'
        WHEN 'reply' THEN ${t.entityType} = 'comment'
        WHEN 'mention' THEN ${t.entityType} IN ('comment', 'review', 'discussion')
        WHEN 'moderation' THEN ${t.entityType} = 'moderation_action'
        ELSE FALSE END)`,
    ),
    check('notifications_key_check', sql`num_nonnulls(${t.groupKey}, ${t.dedupeKey}) = 1`),
    check('notifications_actor_count_check', sql`${t.actorCount} >= 0`),
    check('notifications_bumped_check', sql`${t.bumpedAt} >= ${t.createdAt}`),
  ],
);

/** The people behind a notification, newest first. */
export const notificationActors = pgTable(
  'notification_actors',
  {
    notificationId: uuid()
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    actorId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.notificationId, t.actorId] }),
    // The latest few people of one notification.
    index('notification_actors_recent_idx').on(
      t.notificationId,
      t.createdAt.desc(),
      t.actorId.desc(),
    ),
    // Retracting one person, and erasing an account.
    index('notification_actors_actor_idx').on(t.actorId),
  ],
);

/**
 * What a person chose to hear about. A missing row means the default (on), so
 * a person who never opened the page has no rows. Channels other than the
 * notification centre are designed (DATABASE.md § 9) and arrive with columns here.
 */
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    userId: userRef(),
    type: text().$type<(typeof OPTIONAL_NOTIFICATION_TYPES)[number]>().notNull(),
    inApp: boolean().notNull().default(true),
    updatedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.type] }),
    check('notification_preferences_type_check', oneOf(t.type, OPTIONAL_NOTIFICATION_TYPES)),
  ],
);
