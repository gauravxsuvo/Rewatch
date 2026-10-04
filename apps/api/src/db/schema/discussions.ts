import { DISCUSSION_BODY_MAX, DISCUSSION_TITLE_MAX } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { media, people } from './catalog';
import { MODERATION_STATES, oneOf, primaryId, timestamps, timestamptz } from './columns';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/**
 * A conversation started about one work (a film, series, season, episode, album or track) or
 * one person (ADR-065): exactly one of `media_id` and `person_id`. The replies are
 * `comments` rows hanging under it (`comments.discussion_id`), so reporting, mentions, likes,
 * editing and notifications are the ones that already exist.
 *
 * `subject_id` is whichever of the two is set (UUIDs do not collide across tables), so one set
 * of indexes serves a work's list and a person's list. `reply_count` counts the live, visible
 * replies of every level; `last_activity_at` is the sort key of "active" and only ever
 * increases. Deleting keeps the row (`deleted_at`) but erases the text; a nightly job removes
 * old tombstones. Spoiler scope: `contains_spoilers`, and for series and seasons
 * `spoiler_through_media_id` (a season or episode), checked by the service.
 */
export const discussions = pgTable(
  'discussions',
  {
    id: primaryId(),
    authorId: userRef(),
    mediaId: uuid().references(() => media.id, { onDelete: 'restrict' }),
    personId: uuid().references(() => people.id, { onDelete: 'restrict' }),
    subjectId: uuid().generatedAlwaysAs(sql`coalesce(media_id, person_id)`),
    title: text().notNull(),
    body: text().notNull().default(''),
    containsSpoilers: boolean().notNull().default(false),
    spoilerThroughMediaId: uuid().references(() => media.id, { onDelete: 'restrict' }),
    voteCount: integer().notNull().default(0),
    replyCount: integer().notNull().default(0),
    moderationState: text()
      .$type<(typeof MODERATION_STATES)[number]>()
      .notNull()
      .default('visible'),
    pinnedAt: timestamptz(),
    pinnedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    lockedAt: timestamptz(),
    lockedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    /** Moderators closed it: its author cannot open it again. */
    lockedByStaff: boolean().notNull().default(false),
    lastActivityAt: timestamptz().notNull().defaultNow(),
    editedAt: timestamptz(),
    deletedAt: timestamptz(),
    ...timestamps(),
  },
  (t) => {
    const live = sql`${t.deletedAt} IS NULL AND ${t.moderationState} = 'visible'`;
    return [
      // A work's or person's list, in each order (pinned ones are read on their own).
      index('discussions_subject_active_idx')
        .on(t.subjectId, t.lastActivityAt.desc(), t.id.desc())
        .where(live),
      index('discussions_subject_new_idx')
        .on(t.subjectId, t.createdAt.desc(), t.id.desc())
        .where(live),
      index('discussions_subject_top_idx')
        .on(t.subjectId, t.voteCount.desc(), t.createdAt.desc(), t.id.desc())
        .where(live),
      index('discussions_pinned_idx')
        .on(t.subjectId, t.pinnedAt.desc())
        .where(sql`${live} AND ${t.pinnedAt} IS NOT NULL`),
      // The community page: everything, in each order.
      index('discussions_recent_idx').on(t.lastActivityAt.desc(), t.id.desc()).where(live),
      index('discussions_created_idx').on(t.createdAt.desc(), t.id.desc()).where(live),
      index('discussions_top_idx')
        .on(t.voteCount.desc(), t.createdAt.desc(), t.id.desc())
        .where(live),
      // A person's own (the hourly cap, the moderators' counts).
      index('discussions_author_idx').on(t.authorId, t.createdAt.desc()),
      // Moves of the merge tool and the FKs that restrict.
      index('discussions_media_idx')
        .on(t.mediaId)
        .where(sql`${t.mediaId} IS NOT NULL`),
      index('discussions_person_idx')
        .on(t.personId)
        .where(sql`${t.personId} IS NOT NULL`),
      index('discussions_spoiler_media_idx')
        .on(t.spoilerThroughMediaId)
        .where(sql`${t.spoilerThroughMediaId} IS NOT NULL`),
      index('discussions_deleted_idx')
        .on(t.deletedAt)
        .where(sql`${t.deletedAt} IS NOT NULL`),
      // What moderators acted on: a handful of rows, listed and counted without a scan.
      index('discussions_moderated_idx')
        .on(t.id)
        .where(sql`${t.moderationState} <> 'visible'`),
      check('discussions_moderation_check', oneOf(t.moderationState, MODERATION_STATES)),
      check('discussions_subject_check', sql`num_nonnulls(${t.mediaId}, ${t.personId}) = 1`),
      check(
        'discussions_title_check',
        sql`char_length(${t.title}) <= ${sql.raw(String(DISCUSSION_TITLE_MAX))}
          AND (${t.deletedAt} IS NOT NULL OR char_length(${t.title}) >= 1)`,
      ),
      check(
        'discussions_body_check',
        sql`char_length(${t.body}) <= ${sql.raw(String(DISCUSSION_BODY_MAX))}`,
      ),
      check('discussions_counts_check', sql`${t.voteCount} >= 0 AND ${t.replyCount} >= 0`),
      // Spoilers are measured against a work: a person's discussion has none, and a scope needs the flag.
      check(
        'discussions_spoiler_scope_check',
        sql`(${t.containsSpoilers} OR ${t.spoilerThroughMediaId} IS NULL)
          AND (${t.personId} IS NULL OR NOT ${t.containsSpoilers})`,
      ),
      // A pin and a lock each name when and (but for an erased account) who.
      check('discussions_pinned_check', sql`(${t.pinnedAt} IS NULL) <= (${t.pinnedBy} IS NULL)`),
      check(
        'discussions_locked_check',
        sql`(${t.lockedAt} IS NOT NULL OR (${t.lockedBy} IS NULL AND NOT ${t.lockedByStaff}))`,
      ),
    ];
  },
);

/** One vote per person per discussion (up only: a vote says "this is worth discussing"). */
export const discussionVotes = pgTable(
  'discussion_votes',
  {
    discussionId: uuid()
      .notNull()
      .references(() => discussions.id, { onDelete: 'cascade' }),
    userId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.discussionId, t.userId] }),
    index('discussion_votes_user_idx').on(t.userId, t.createdAt.desc()),
  ],
);

export type DiscussionRow = typeof discussions.$inferSelect;
