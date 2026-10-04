import { z } from 'zod';
import { ACCOUNT_STATUSES, USER_ROLES } from './auth';
import { multiLine } from './fields';
import { pageQuerySchema, pageSchema } from './pagination';
import { userSummarySchema } from './social';

// ── Enums & limits ───────────────────────────────────────────────────────────

/**
 * Where a review, comment, list or discussion stands. Everything but `visible` is hidden
 * from everyone except its author (who sees a notice) and moderators.
 *  - `hidden`: withheld, the author still reads their own text;
 *  - `removed`: taken down, the text is withheld from the author too.
 */
export const MODERATION_STATES = ['visible', 'hidden', 'removed'] as const;
export type ModerationState = (typeof MODERATION_STATES)[number];

/**
 * What can be reported, and what moderators act on. A `user` is a profile; a
 * `comment` is also a reply in a discussion.
 */
export const REPORT_ENTITY_TYPES = ['review', 'comment', 'list', 'discussion', 'user'] as const;
export type ReportEntityType = (typeof REPORT_ENTITY_TYPES)[number];

export const REPORT_REASONS = [
  'spam',
  'harassment',
  'hate',
  'spoilers',
  'sexual',
  'violence',
  'impersonation',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_STATUSES = ['open', 'actioned', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_DETAILS_MAX = 2_000;
/** Reports one person can file in an hour. */
export const REPORTS_PER_HOUR = 20;

/** Decisions the person concerned is told about. */
export const NOTIFIED_ACTIONS = [
  'hide',
  'remove',
  'restore',
  'warn',
  'suspend',
  'unsuspend',
  'ban',
  'unban',
  'scrub',
] as const;
export type NotifiedAction = (typeof NOTIFIED_ACTIONS)[number];

/** Decisions a moderator records. `dismiss` closes a case with no action on the content or person. */
export const MODERATION_ACTIONS = [...NOTIFIED_ACTIONS, 'dismiss'] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

/** Actions on a review, comment, list or discussion. */
export const CONTENT_ACTIONS = ['hide', 'remove', 'restore'] as const;
/** Actions on a person. `scrub` clears the free text and images of a profile. */
export const PERSON_ACTIONS = ['warn', 'suspend', 'unsuspend', 'ban', 'unban', 'scrub'] as const;
/** Only admins may do these. */
export const ADMIN_ONLY_ACTIONS = ['ban', 'unban'] as const;
/** The person must be told why. */
const MESSAGE_REQUIRED = ['remove', 'warn', 'suspend', 'ban', 'scrub'] as const;

export const MODERATION_MESSAGE_MAX = 1_000;
export const MODERATION_NOTE_MAX = 2_000;
/** The longest a suspension can run. */
export const SUSPENSION_MAX_DAYS = 365;

export const ModerationErrorCode = {
  /** Reviews, comments, lists and discussions that moderators acted on cannot be edited, only deleted. */
  ContentModerated: 'content_moderated',
  /** The thing is already in that state (or someone just changed it): reload and look again. */
  Conflict: 'moderation_conflict',
  /** You cannot report yourself or your own content. */
  OwnContent: 'own_content',
} as const;

/** Where a case stands for the thing reported (`gone`: it no longer exists at all). */
export const ENTITY_STATES = ['visible', 'hidden', 'removed', 'deleted', 'gone'] as const;
export type EntityState = (typeof ENTITY_STATES)[number];

// ── Shapes: what people see ──────────────────────────────────────────────────

/** Sent only to the author of moderated content: what happened and why. */
export const moderationNoticeSchema = z.object({
  state: z.enum(['hidden', 'removed']),
  category: z.enum(REPORT_REASONS).nullable(),
  /** What the moderator told the author; null when they gave no words. */
  message: z.string().nullable(),
  at: z.iso.datetime(),
});

/** Where the person stands now: a suspension runs until a date. */
export const myModerationSchema = z.object({
  suspension: z
    .object({
      until: z.iso.datetime(),
      category: z.enum(REPORT_REASONS).nullable(),
      message: z.string().nullable(),
      at: z.iso.datetime(),
    })
    .nullable(),
});

/** What a moderator's notice points at, in words and as a path on the site. */
export const moderationSubjectSchema = z.object({
  kind: z.enum(REPORT_ENTITY_TYPES),
  label: z.string(),
  path: z.string().nullable(),
});

// ── Shapes: moderators ───────────────────────────────────────────────────────

/** What a decision was about, as recorded: the words and the path it lived at. */
const decisionSubjectSchema = z.object({ label: z.string(), path: z.string().nullable() });

export const adminUserSchema = userSummarySchema.extend({
  role: z.enum(USER_ROLES),
  status: z.enum(ACCOUNT_STATUSES),
  suspendedUntil: z.iso.datetime().nullable(),
});

export const moderationActionSchema = z.object({
  id: z.uuid(),
  action: z.enum(MODERATION_ACTIONS),
  entityType: z.enum(REPORT_ENTITY_TYPES),
  entityId: z.uuid(),
  moderator: userSummarySchema.nullable(),
  /** The person it concerned (the author, or the person acted on); null once their account is erased. */
  target: userSummarySchema.nullable(),
  category: z.enum(REPORT_REASONS).nullable(),
  /** Shown to the person. */
  message: z.string().nullable(),
  /** For moderators only. */
  note: z.string().nullable(),
  /** A suspension's end. */
  expiresAt: z.iso.datetime().nullable(),
  subject: decisionSubjectSchema,
  createdAt: z.iso.datetime(),
});

export const moderationActionPageSchema = pageSchema(moderationActionSchema);

const reasonCountSchema = z.object({
  reason: z.enum(REPORT_REASONS),
  count: z.number().int(),
});

/** One thing with open reports against it: what the queue lists (decided once, however many people reported). */
export const reportCaseSchema = z.object({
  entityType: z.enum(REPORT_ENTITY_TYPES),
  entityId: z.uuid(),
  /** Open reports about it. */
  reportCount: z.number().int(),
  reasons: z.array(reasonCountSchema),
  firstReportedAt: z.iso.datetime(),
  lastReportedAt: z.iso.datetime(),
  entityState: z.enum(ENTITY_STATES),
  owner: adminUserSchema.nullable(),
  /** From the latest report's snapshot: "Review of Dune", "@alice". */
  label: z.string(),
  excerpt: z.string().nullable(),
});

export const reportCasePageSchema = pageSchema(reportCaseSchema);

export const adminReportSchema = z.object({
  id: z.uuid(),
  /** Null once the reporter's account is erased. */
  reporter: userSummarySchema.nullable(),
  reason: z.enum(REPORT_REASONS),
  details: z.string().nullable(),
  /** What the reporter was looking at when they reported. */
  snapshot: z.record(z.string(), z.unknown()),
  status: z.enum(REPORT_STATUSES),
  createdAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
  actionId: z.uuid().nullable(),
});

const detailValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** A thing as it is now, read without the visibility rules (moderators see everything). */
export const adminContentSchema = z.object({
  kind: z.enum(REPORT_ENTITY_TYPES),
  id: z.uuid(),
  state: z.enum(MODERATION_STATES),
  /** The author deleted it (the text is gone). */
  deleted: z.boolean(),
  label: z.string(),
  body: z.string().nullable(),
  details: z.record(z.string(), detailValueSchema),
  /** Where it lives on the site, when it can be opened. */
  path: z.string().nullable(),
  owner: adminUserSchema.nullable(),
  createdAt: z.iso.datetime(),
});

export const adminContentPageSchema = pageSchema(adminContentSchema);

export const caseDetailSchema = z.object({
  entityType: z.enum(REPORT_ENTITY_TYPES),
  entityId: z.uuid(),
  entityState: z.enum(ENTITY_STATES),
  owner: adminUserSchema.nullable(),
  /** Null when it no longer exists. */
  content: adminContentSchema.nullable(),
  reports: z.array(adminReportSchema),
  history: z.array(moderationActionSchema),
});

export const adminOverviewSchema = z.object({
  openCases: z.number().int(),
  openReports: z.number().int(),
  oldestOpenAt: z.iso.datetime().nullable(),
  actionsLast7Days: z.number().int(),
  hiddenContent: z.number().int(),
  removedContent: z.number().int(),
  activeSuspensions: z.number().int(),
  banned: z.number().int(),
});

export const adminUserDetailSchema = z.object({
  user: adminUserSchema.extend({
    /** Admins only. */
    email: z.string().nullable(),
    emailVerified: z.boolean(),
    createdAt: z.iso.datetime(),
    lastActiveAt: z.iso.datetime().nullable(),
    deletionRequestedAt: z.iso.datetime().nullable(),
  }),
  counts: z.object({
    reviews: z.number().int(),
    comments: z.number().int(),
    lists: z.number().int(),
    discussions: z.number().int(),
    reportsAgainstOpen: z.number().int(),
    reportsAgainstTotal: z.number().int(),
    reportsFiled: z.number().int(),
    actions: z.number().int(),
  }),
  history: z.array(moderationActionSchema),
});

export const adminUserPageSchema = pageSchema(adminUserSchema);

export const auditEntrySchema = z.object({
  id: z.uuid(),
  action: z.string(),
  actor: userSummarySchema.nullable(),
  entityType: z.string().nullable(),
  entityId: z.uuid().nullable(),
  ip: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});

export const auditPageSchema = pageSchema(auditEntrySchema);

// ── Requests ─────────────────────────────────────────────────────────────────

export const reportCreateBodySchema = z
  .object({
    entityType: z.enum(REPORT_ENTITY_TYPES),
    /** The review, comment, list or discussion id, or the user's id for a profile. */
    entityId: z.uuid(),
    reason: z.enum(REPORT_REASONS),
    details: multiLine(REPORT_DETAILS_MAX).optional(),
  })
  .strict();

export const reportResultSchema = z.object({ reported: z.literal(true) });

export const moderationActionBodySchema = z
  .object({
    action: z.enum(MODERATION_ACTIONS),
    entityType: z.enum(REPORT_ENTITY_TYPES),
    entityId: z.uuid(),
    category: z.enum(REPORT_REASONS).optional(),
    /** What the person is told. */
    message: multiLine(MODERATION_MESSAGE_MAX).optional(),
    /** For moderators only. */
    note: multiLine(MODERATION_NOTE_MAX).optional(),
    /** When a suspension ends. */
    until: z.iso.datetime().optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    const onContent = (CONTENT_ACTIONS as readonly string[]).includes(body.action);
    const onPerson = (PERSON_ACTIONS as readonly string[]).includes(body.action);
    if (onContent && body.entityType === 'user') {
      issue('entityType', 'This applies to a review, comment, list or discussion');
    }
    if (onPerson && body.entityType !== 'user') {
      issue('entityType', 'This applies to a person: use their id');
    }
    if ((MESSAGE_REQUIRED as readonly string[]).includes(body.action) && !body.message) {
      issue('message', 'Tell the person why');
    }
    if (body.action === 'suspend' && !body.until) issue('until', 'Say when the suspension ends');
    if (body.action !== 'suspend' && body.until) issue('until', 'Only a suspension has an end');
  });

export const moderationActionResultSchema = moderationActionSchema.extend({
  /** How many open reports this decision closed. */
  resolvedReports: z.number().int(),
});

export const CASE_SORTS = ['oldest', 'most_reported'] as const;

/** The queue: things with open reports, the one waiting longest first (or the most reported). */
export const reportCasesQuerySchema = pageQuerySchema.extend({
  sort: z.enum(CASE_SORTS).default('oldest'),
  entityType: z.enum(REPORT_ENTITY_TYPES).optional(),
  /** Only cases with an open report for this reason. */
  reason: z.enum(REPORT_REASONS).optional(),
});

export const caseParamsSchema = z.object({
  entityType: z.enum(REPORT_ENTITY_TYPES),
  entityId: z.uuid(),
});

export const adminUsersQuerySchema = pageQuerySchema.extend({
  /** A username or display name prefix. */
  q: z.string().trim().min(1).max(30).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  role: z.enum(USER_ROLES).optional(),
});

export const adminUserParamsSchema = z.object({ id: z.uuid() });

export const adminContentQuerySchema = pageQuerySchema.extend({
  state: z.enum(['hidden', 'removed']).optional(),
  type: z.enum(['review', 'comment', 'list', 'discussion']).optional(),
});

export const moderationActionsQuerySchema = pageQuerySchema.extend({
  entityType: z.enum(REPORT_ENTITY_TYPES).optional(),
  entityId: z.uuid().optional(),
  targetUserId: z.uuid().optional(),
  moderatorId: z.uuid().optional(),
  action: z.enum(MODERATION_ACTIONS).optional(),
});

export const auditQuerySchema = pageQuerySchema.extend({
  /** An action prefix such as `moderation.` or `auth.login`. */
  action: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z_.]+$/)
    .optional(),
  actorId: z.uuid().optional(),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type ModerationNotice = z.infer<typeof moderationNoticeSchema>;
export type MyModeration = z.infer<typeof myModerationSchema>;
export type ModerationSubject = z.infer<typeof moderationSubjectSchema>;
export type AdminUser = z.infer<typeof adminUserSchema>;
export type ModerationActionRecord = z.infer<typeof moderationActionSchema>;
export type ReportCase = z.infer<typeof reportCaseSchema>;
export type AdminReport = z.infer<typeof adminReportSchema>;
export type AdminContent = z.infer<typeof adminContentSchema>;
export type CaseDetail = z.infer<typeof caseDetailSchema>;
export type AdminOverview = z.infer<typeof adminOverviewSchema>;
export type AdminUserDetail = z.infer<typeof adminUserDetailSchema>;
export type AuditEntry = z.infer<typeof auditEntrySchema>;
export type ReportCreateBody = z.infer<typeof reportCreateBodySchema>;
export type ModerationActionBody = z.infer<typeof moderationActionBodySchema>;
export type ModerationActionResult = z.infer<typeof moderationActionResultSchema>;
export type ReportCasesQuery = z.infer<typeof reportCasesQuerySchema>;
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;
export type AdminContentQuery = z.infer<typeof adminContentQuerySchema>;
export type ModerationActionsQuery = z.infer<typeof moderationActionsQuerySchema>;
export type AuditQuery = z.infer<typeof auditQuerySchema>;
