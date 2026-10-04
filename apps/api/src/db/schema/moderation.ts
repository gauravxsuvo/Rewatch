import {
  MODERATION_ACTIONS,
  MODERATION_MESSAGE_MAX,
  MODERATION_NOTE_MAX,
  REPORT_DETAILS_MAX,
  REPORT_ENTITY_TYPES,
  REPORT_REASONS,
  REPORT_STATUSES,
  type ModerationAction,
  type ReportEntityType,
  type ReportReason,
  type ReportStatus,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { oneOf, primaryId, timestamptz } from './columns';

/**
 * What a moderator decided, one row per decision (hiding a review, suspending a
 * person, dismissing a case). Append-only: a trigger refuses changes and
 * deletes, except that erasing an account may null the person references (the
 * decision stays). `entity_id` is not a foreign key, because the thing may be deleted
 * later and the record must outlive it (ADR-017); `subject` keeps what it was
 * ("Review of Dune") and the path it lived at. `message` is what the person was
 * told, `note` is for moderators only.
 */
export const moderationActions = pgTable(
  'moderation_actions',
  {
    id: primaryId(),
    moderatorId: uuid().references(() => users.id, { onDelete: 'set null' }),
    action: text().$type<ModerationAction>().notNull(),
    entityType: text().$type<ReportEntityType>().notNull(),
    entityId: uuid().notNull(),
    /** The person it concerned: the author of the content, or the person acted on. */
    targetUserId: uuid().references(() => users.id, { onDelete: 'set null' }),
    category: text().$type<ReportReason>(),
    message: text(),
    note: text(),
    /** When a suspension ends. */
    expiresAt: timestamptz(),
    subject: jsonb().$type<{ label: string; path: string | null }>().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    // One thing's history, newest first (a case, the author's notice).
    index('moderation_actions_entity_idx').on(
      t.entityType,
      t.entityId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    // A person's history.
    index('moderation_actions_target_idx').on(t.targetUserId, t.createdAt.desc(), t.id.desc()),
    // The log, newest first.
    index('moderation_actions_recent_idx').on(t.createdAt.desc(), t.id.desc()),
    index('moderation_actions_moderator_idx').on(t.moderatorId, t.createdAt.desc()),
    check('moderation_actions_action_check', oneOf(t.action, MODERATION_ACTIONS)),
    check('moderation_actions_entity_type_check', oneOf(t.entityType, REPORT_ENTITY_TYPES)),
    check(
      'moderation_actions_category_check',
      sql`${t.category} IS NULL OR ${oneOf(t.category, REPORT_REASONS)}`,
    ),
    check(
      'moderation_actions_message_check',
      sql`${t.message} IS NULL OR char_length(${t.message}) BETWEEN 1 AND ${sql.raw(String(MODERATION_MESSAGE_MAX))}`,
    ),
    check(
      'moderation_actions_note_check',
      sql`${t.note} IS NULL OR char_length(${t.note}) BETWEEN 1 AND ${sql.raw(String(MODERATION_NOTE_MAX))}`,
    ),
    // Only a suspension has an end.
    check(
      'moderation_actions_expires_check',
      sql`(${t.action} = 'suspend') = (${t.expiresAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * One person's complaint about one thing (ADR-039): a review, comment, list or
 * profile (`entity_id` is the user for a profile). `snapshot` is what they were
 * looking at, so evidence survives edits and deletion; `entity_owner_id` is who
 * is accountable for it. Open reports of one thing are one case in the queue;
 * a decision resolves them all together (`action_id`). A person has at most one
 * open report per thing.
 */
export const reports = pgTable(
  'reports',
  {
    id: primaryId(),
    reporterId: uuid().references(() => users.id, { onDelete: 'set null' }),
    entityType: text().$type<ReportEntityType>().notNull(),
    entityId: uuid().notNull(),
    entityOwnerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    reason: text().$type<ReportReason>().notNull(),
    details: text(),
    snapshot: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    status: text().$type<ReportStatus>().notNull().default('open'),
    resolvedAt: timestamptz(),
    /** The decision that closed it. */
    actionId: uuid().references(() => moderationActions.id, { onDelete: 'set null' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => {
    const open = sql`${t.status} = 'open'`;
    return [
      uniqueIndex('reports_open_uniq').on(t.reporterId, t.entityType, t.entityId).where(open),
      // The queue: open reports grouped by thing.
      index('reports_open_entity_idx').on(t.entityType, t.entityId, t.createdAt).where(open),
      // One thing's reports, newest first (the case page, closing them).
      index('reports_entity_idx').on(t.entityType, t.entityId, t.createdAt.desc(), t.id.desc()),
      // Reports about a person's things, and what a person filed (the hourly cap).
      index('reports_owner_idx').on(t.entityOwnerId),
      index('reports_reporter_idx').on(t.reporterId, t.createdAt.desc()),
      // Retention of resolved reports.
      index('reports_resolved_idx')
        .on(t.resolvedAt)
        .where(sql`${t.status} <> 'open'`),
      check('reports_entity_type_check', oneOf(t.entityType, REPORT_ENTITY_TYPES)),
      check('reports_reason_check', oneOf(t.reason, REPORT_REASONS)),
      check('reports_status_check', oneOf(t.status, REPORT_STATUSES)),
      check(
        'reports_details_check',
        sql`${t.details} IS NULL OR char_length(${t.details}) BETWEEN 1 AND ${sql.raw(String(REPORT_DETAILS_MAX))}`,
      ),
      // Open means unresolved; resolved means a time (and, but for a purge, a decision).
      check('reports_resolved_check', sql`(${t.status} = 'open') = (${t.resolvedAt} IS NULL)`),
    ];
  },
);

export type ReportRow = typeof reports.$inferSelect;
export type ModerationActionRow = typeof moderationActions.$inferSelect;
