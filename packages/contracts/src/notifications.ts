import { z } from 'zod';
import { ACTIVITY_VERBS } from './activity';
import { mediaSummarySchema, personSummarySchema } from './media';
import { NOTIFIED_ACTIONS, REPORT_REASONS, moderationSubjectSchema } from './moderation';
import { pageQuerySchema, pageSchema } from './pagination';
import { userSummarySchema } from './social';

// ── Enums & limits ───────────────────────────────────────────────────────────

/** What happened to the recipient that they can switch off: each has its own preference switch. */
export const OPTIONAL_NOTIFICATION_TYPES = [
  'follow',
  'follow_request',
  'follow_accepted',
  'review_like',
  'list_like',
  'list_save',
  'comment_like',
  'activity_like',
  'comment',
  'reply',
  'mention',
] as const;
export type OptionalNotificationType = (typeof OPTIONAL_NOTIFICATION_TYPES)[number];

/**
 * Everything a notification can be. A moderators' notice (`moderation`) has no
 * person behind it and no switch: a person is always told what was done to them.
 */
export const NOTIFICATION_TYPES = [...OPTIONAL_NOTIFICATION_TYPES, 'moderation'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** What a notification points at; which one follows from the type (a mention may be in a comment, a review or a discussion). */
export const NOTIFICATION_ENTITY_TYPES = [
  'user',
  'review',
  'list',
  'comment',
  'discussion',
  'activity',
  'moderation_action',
] as const;
export type NotificationEntityType = (typeof NOTIFICATION_ENTITY_TYPES)[number];

/**
 * Types whose events fold into one notification while it is unread ("Ann and 4
 * others liked your review"); every other type is one notification per event.
 */
export const GROUPED_NOTIFICATION_TYPES = [
  'follow',
  'review_like',
  'list_like',
  'list_save',
  'comment_like',
  'activity_like',
] as const satisfies readonly NotificationType[];

/** How many of the latest people a notification names; the rest are a count. */
export const NOTIFICATION_ACTOR_PREVIEW = 3;
/** The unread badge counts up to this many and then says "more". */
export const UNREAD_COUNT_CAP = 99;
/** Most `@name` mentions in one text that notify anyone. */
export const MENTION_LIMIT = 10;
/** Most notifications one request can mark as read by id. */
export const NOTIFICATION_READ_BATCH = 100;

// ── Shapes ───────────────────────────────────────────────────────────────────

/** A review, enough to name and link it (`/@author/review/<id>`). */
export const reviewRefSchema = z.object({
  id: z.uuid(),
  author: userSummarySchema,
  media: mediaSummarySchema,
});

/** A list, enough to name and link it (`/@owner/lists/<slug>`). */
export const listRefSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  owner: userSummarySchema,
});

/** A discussion, enough to name and link it (`/discussions/<id>`). */
export const discussionRefSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  author: userSummarySchema,
  /** What it is about: a work or a person. */
  about: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('media'), media: mediaSummarySchema }),
    z.object({ kind: z.literal('person'), person: personSummarySchema }),
  ]),
});

/** A comment and the review, list or discussion it hangs under. */
export const commentRefSchema = z.object({
  id: z.uuid(),
  /** The start of the text; null when it is withheld (a thread under a spoiler review). */
  excerpt: z.string().nullable(),
  on: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('review'), review: reviewRefSchema }),
    z.object({ kind: z.literal('list'), list: listRefSchema }),
    z.object({ kind: z.literal('discussion'), discussion: discussionRefSchema }),
  ]),
});

/** What an activity was about, for "liked your …". */
export const activityRefSchema = z.object({
  id: z.uuid(),
  verb: z.enum(ACTIVITY_VERBS),
  /** The work, for a log, a rating or a review. */
  media: mediaSummarySchema.nullable(),
});

const base = {
  id: z.uuid(),
  /** The latest people (newest first, at most `NOTIFICATION_ACTOR_PREVIEW`) the viewer can see. */
  actors: z.array(userSummarySchema),
  /** How many people in all (a grouped notification can have thousands). */
  actorCount: z.number().int(),
  /** When it happened, or last gained a person. */
  at: z.iso.datetime(),
  read: z.boolean(),
};

export const notificationSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('follow') }),
  z.object({ ...base, type: z.literal('follow_request') }),
  z.object({ ...base, type: z.literal('follow_accepted') }),
  z.object({ ...base, type: z.literal('review_like'), review: reviewRefSchema }),
  z.object({ ...base, type: z.literal('list_like'), list: listRefSchema }),
  z.object({ ...base, type: z.literal('list_save'), list: listRefSchema }),
  z.object({ ...base, type: z.literal('comment_like'), comment: commentRefSchema }),
  z.object({ ...base, type: z.literal('activity_like'), activity: activityRefSchema }),
  z.object({ ...base, type: z.literal('comment'), comment: commentRefSchema }),
  z.object({ ...base, type: z.literal('reply'), comment: commentRefSchema }),
  z.object({
    ...base,
    type: z.literal('mention'),
    in: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('comment'), comment: commentRefSchema }),
      z.object({ kind: z.literal('review'), review: reviewRefSchema }),
      z.object({ kind: z.literal('discussion'), discussion: discussionRefSchema }),
    ]),
  }),
  z.object({
    ...base,
    type: z.literal('moderation'),
    /** What the moderators did. */
    action: z.enum(NOTIFIED_ACTIONS),
    category: z.enum(REPORT_REASONS).nullable(),
    /** What the moderator told the person; null when they gave no words. */
    message: z.string().nullable(),
    /** A suspension's end. */
    until: z.iso.datetime().nullable(),
    /** What it was about (a review, a comment, a list, their profile); null for an action on the account. */
    subject: moderationSubjectSchema.nullable(),
  }),
]);

export const notificationPageSchema = pageSchema(notificationSchema);

export const unreadCountSchema = z.object({
  /** Unread notifications, at most `UNREAD_COUNT_CAP`. */
  count: z.number().int(),
  /** There are more than `UNREAD_COUNT_CAP`. */
  capped: z.boolean(),
});

export const notificationPreferenceSchema = z.object({
  type: z.enum(OPTIONAL_NOTIFICATION_TYPES),
  /** Show these in the notification centre. */
  inApp: z.boolean(),
});

export const notificationPreferencesSchema = z.object({
  /** One entry per type that has a switch, in `OPTIONAL_NOTIFICATION_TYPES` order. */
  items: z.array(notificationPreferenceSchema),
});

// ── Requests ─────────────────────────────────────────────────────────────────

export const notificationsQuerySchema = pageQuerySchema.extend({
  /** Only the ones not read yet. */
  unread: z.stringbool().default(false),
});

export const notificationsReadBodySchema = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(NOTIFICATION_READ_BATCH) }).strict(),
  z
    .object({
      all: z.literal(true),
      /**
       * The newest `at` the client has shown: anything that arrived or gained a
       * person after it stays unread, so "mark all as read" cannot swallow what
       * the person has not seen.
       */
      upTo: z.iso.datetime().optional(),
    })
    .strict(),
]);

export const notificationPreferencesUpdateSchema = z
  .object({
    items: z.array(notificationPreferenceSchema).min(1).max(OPTIONAL_NOTIFICATION_TYPES.length),
  })
  .strict()
  .refine((body) => new Set(body.items.map((item) => item.type)).size === body.items.length, {
    message: 'Each type can appear once',
    path: ['items'],
  });

// ── Types ────────────────────────────────────────────────────────────────────

export type Notification = z.infer<typeof notificationSchema>;
export type NotificationPage = z.infer<typeof notificationPageSchema>;
export type NotificationsQuery = z.infer<typeof notificationsQuerySchema>;
export type NotificationsReadBody = z.infer<typeof notificationsReadBodySchema>;
export type UnreadCount = z.infer<typeof unreadCountSchema>;
export type NotificationPreference = z.infer<typeof notificationPreferenceSchema>;
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export type NotificationPreferencesUpdate = z.infer<typeof notificationPreferencesUpdateSchema>;
export type ReviewRef = z.infer<typeof reviewRefSchema>;
export type ListRef = z.infer<typeof listRefSchema>;
export type DiscussionRef = z.infer<typeof discussionRefSchema>;
export type CommentRef = z.infer<typeof commentRefSchema>;
export type ActivityRef = z.infer<typeof activityRefSchema>;
