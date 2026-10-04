import { z } from 'zod';
import { multiLine, requiredSingleLine } from './fields';
import { mediaSummarySchema, personSummarySchema } from './media';
import { moderationNoticeSchema } from './moderation';
import { pageQuerySchema, pageSchema } from './pagination';
import { userSummarySchema } from './social';

// ── Enums & limits ───────────────────────────────────────────────────────────

export const DISCUSSION_TITLE_MAX = 140;
export const DISCUSSION_BODY_MAX = 10_000;
/** Discussions one person can start in an hour. */
export const DISCUSSIONS_PER_HOUR = 10;
/** Pinned discussions one work or person can have at the top of its list. */
export const PINNED_PER_SUBJECT = 3;

/**
 * `active`: the latest reply (or the discussion itself) first. `new`: newest first.
 * `top`: most voted first.
 */
export const DISCUSSION_SORTS = ['active', 'new', 'top'] as const;
export type DiscussionSort = (typeof DISCUSSION_SORTS)[number];

/** The community page narrows by what the discussions are about. */
export const DISCUSSION_HUB_KINDS = ['film', 'series', 'album', 'person'] as const;
export type DiscussionHubKind = (typeof DISCUSSION_HUB_KINDS)[number];

export const DiscussionErrorCode = {
  /** The discussion is closed to new replies. */
  Locked: 'discussion_locked',
  /** A work or person can have only so many pinned discussions. */
  PinLimit: 'pin_limit',
  /** Moderators locked it: only they can open it again. */
  LockedByStaff: 'locked_by_staff',
  /** A person cannot mark spoilers: spoilers are measured against a work. */
  SpoilersNeedAWork: 'spoilers_need_a_work',
} as const;

// ── Shapes ───────────────────────────────────────────────────────────────────

/** What a discussion is about: a film, series, season, episode, album or track, or a person. */
export const discussionSubjectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('media'), media: mediaSummarySchema }),
  z.object({ kind: z.literal('person'), person: personSummarySchema }),
]);

/** A discussion as lists show it: no text, so nothing in a list can give things away. */
export const discussionSummarySchema = z.object({
  id: z.uuid(),
  subject: discussionSubjectSchema,
  author: userSummarySchema,
  title: z.string(),
  /** The text (and so the replies) is withheld from people who have not got through what it spoils. */
  containsSpoilers: z.boolean(),
  /** Votes. */
  voteCount: z.number().int(),
  /** Replies the discussion has had, all levels. */
  replyCount: z.number().int(),
  votedByMe: z.boolean(),
  pinned: z.boolean(),
  /** Closed to new replies. */
  locked: z.boolean(),
  createdAt: z.iso.datetime(),
  /** The latest reply, or the discussion's own time. */
  lastActivityAt: z.iso.datetime(),
  /** Moderators acted on it: only its author ever receives it (others get a 404). */
  moderation: moderationNoticeSchema.nullable(),
});

export const discussionPermissionsSchema = z.object({
  edit: z.boolean(),
  delete: z.boolean(),
  /** Close or open it for replies: the author, or moderators. */
  lock: z.boolean(),
  /** Put it at the top of its list: moderators. */
  pin: z.boolean(),
  /** Write a reply: signed in, not locked, not moderated. */
  reply: z.boolean(),
  vote: z.boolean(),
});

export const discussionSchema = discussionSummarySchema.extend({
  /** Null while the viewer is behind the spoiler shield, and for a removed discussion. */
  body: z.string().nullable(),
  /** The text and the replies are withheld: the viewer has not got through what it spoils. */
  shielded: z.boolean(),
  /** For a series or season: the last season or episode the spoilers cover (null: the whole work). */
  spoilerThrough: mediaSummarySchema.nullable(),
  editedAt: z.iso.datetime().nullable(),
  /** Moderators closed it: only they can open it again. */
  lockedByStaff: z.boolean(),
  permissions: discussionPermissionsSchema,
});

export const discussionSummaryPageSchema = pageSchema(discussionSummarySchema);

export const voteResultSchema = z.object({ voted: z.boolean(), voteCount: z.number().int() });

// ── Requests ─────────────────────────────────────────────────────────────────

export const discussionParamsSchema = z.object({ id: z.uuid() });

const title = requiredSingleLine(DISCUSSION_TITLE_MAX, 'Give it a title');
const text = multiLine(DISCUSSION_BODY_MAX);

export const discussionCreateBodySchema = z
  .object({
    /** A work... */
    mediaId: z.uuid().optional(),
    /** ...or a person: exactly one. */
    personId: z.uuid().optional(),
    title,
    /** Optional: a question can be a title alone. */
    body: text.optional(),
    containsSpoilers: z.boolean().default(false),
    /** Series and seasons only: how far the spoilers go. Needs `containsSpoilers`. */
    spoilerThroughMediaId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine((body) => (body.mediaId === undefined) !== (body.personId === undefined), {
    message: 'Name a work or a person, not both',
    path: ['mediaId'],
  });

export const discussionUpdateBodySchema = z
  .object({
    title,
    body: text,
    containsSpoilers: z.boolean(),
    spoilerThroughMediaId: z.uuid().nullable(),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to change' });

export const discussionGetQuerySchema = z.object({
  /** Asks for the text even behind a spoiler shield. */
  reveal: z.stringbool().default(false),
});

/** Replies of a discussion: `reveal` lifts the spoiler shield of a shielded discussion. */
export const discussionCommentsQuerySchema = pageQuerySchema.extend({
  reveal: z.stringbool().default(false),
});

export const subjectDiscussionsQuerySchema = pageQuerySchema.extend({
  sort: z.enum(DISCUSSION_SORTS).default('active'),
});

export const hubDiscussionsQuerySchema = subjectDiscussionsQuerySchema.extend({
  kind: z.enum(DISCUSSION_HUB_KINDS).optional(),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type DiscussionSubject = z.infer<typeof discussionSubjectSchema>;
export type DiscussionSummary = z.infer<typeof discussionSummarySchema>;
export type DiscussionPermissions = z.infer<typeof discussionPermissionsSchema>;
export type Discussion = z.infer<typeof discussionSchema>;
export type DiscussionSummaryPage = z.infer<typeof discussionSummaryPageSchema>;
export type VoteResult = z.infer<typeof voteResultSchema>;
/** What the service receives (defaults applied, empty text as null). */
export type DiscussionCreateBody = z.infer<typeof discussionCreateBodySchema>;
export type DiscussionUpdateBody = z.infer<typeof discussionUpdateBodySchema>;
/** What a client sends. */
export type DiscussionCreateInput = z.input<typeof discussionCreateBodySchema>;
export type DiscussionUpdateInput = z.input<typeof discussionUpdateBodySchema>;
