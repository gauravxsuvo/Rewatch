import { z } from 'zod';
import { requiredMultiLine } from './fields';
import { MEDIA_KINDS, mediaSummarySchema } from './media';
import { moderationNoticeSchema } from './moderation';
import { pageQuerySchema, pageSchema } from './pagination';
import { userSummarySchema } from './social';

// ── Enums & limits ───────────────────────────────────────────────────────────

export const REVIEW_BODY_MAX = 20_000;
export const COMMENT_BODY_MAX = 5_000;

/** `popular`: most liked first. `recent`: newest first. `friends`: people you follow (and you), newest first. */
export const REVIEW_SORTS = ['popular', 'recent', 'friends'] as const;
export type ReviewSort = (typeof REVIEW_SORTS)[number];

export const ReviewErrorCode = {
  /** You already review this work: edit that review instead. */
  ReviewExists: 'review_exists',
  /** The spoiler scope is not an episode or season of this series. */
  InvalidSpoilerScope: 'invalid_spoiler_scope',
  /** Replies go under a top-level comment; replies to replies are not allowed. */
  CommentTooDeep: 'comment_too_deep',
  /** You cannot like (or save) your own review, comment or list. */
  OwnContent: 'own_content',
} as const;

// ── Shapes ───────────────────────────────────────────────────────────────────

export const reviewSchema = z.object({
  id: z.uuid(),
  media: mediaSummarySchema,
  author: userSummarySchema,
  /** The author's rating when they wrote the review; null when unrated or kept private. */
  rating: z.number().int().nullable(),
  /** Null while the viewer is behind the spoiler shield (the text is not sent). */
  body: z.string().nullable(),
  /** True when the review has spoilers the viewer has not got through (or chose to be shielded from). */
  shielded: z.boolean(),
  containsSpoilers: z.boolean(),
  /** For series and seasons: the last episode or season the spoilers cover (null: the whole work). */
  spoilerThrough: mediaSummarySchema.nullable(),
  /** The diary entry's date when the review is linked to one and the viewer may see the diary. */
  watchedOn: z.iso.date().nullable(),
  /** Only returned to the author. */
  diaryEntryId: z.uuid().nullable(),
  likeCount: z.number().int(),
  commentCount: z.number().int(),
  likedByMe: z.boolean(),
  publishedAt: z.iso.datetime(),
  editedAt: z.iso.datetime().nullable(),
  /**
   * Moderators acted on it: only its author ever receives it (others get a 404),
   * with `body` null when it was removed.
   */
  moderation: moderationNoticeSchema.nullable(),
});

export const reviewPageSchema = pageSchema(reviewSchema);

export const likeResultSchema = z.object({ liked: z.boolean(), likeCount: z.number().int() });

export const commentSchema = z.object({
  id: z.uuid(),
  /** A comment hangs under a review, a list or a discussion: exactly one of these is set. */
  reviewId: z.uuid().nullable(),
  listId: z.uuid().nullable(),
  discussionId: z.uuid().nullable(),
  /** The top-level comment this replies to, or null. */
  parentId: z.uuid().nullable(),
  /** Null for a deleted comment kept as a placeholder because it has replies. */
  author: userSummarySchema.nullable(),
  /** Null for a deleted comment. */
  body: z.string().nullable(),
  deleted: z.boolean(),
  likeCount: z.number().int(),
  likedByMe: z.boolean(),
  /** Replies the viewer can see (always 0 for a reply). */
  replyCount: z.number().int(),
  createdAt: z.iso.datetime(),
  editedAt: z.iso.datetime().nullable(),
  /**
   * Moderators acted on it. Its author receives it with a notice (and no text
   * when it was removed); everyone else gets a placeholder (no author, no text)
   * when replies hang under it, and nothing otherwise.
   */
  moderation: moderationNoticeSchema.nullable(),
});

export const commentPageSchema = pageSchema(commentSchema);

// ── Requests ─────────────────────────────────────────────────────────────────

export const reviewParamsSchema = z.object({ id: z.uuid() });
export const commentParamsSchema = z.object({ id: z.uuid() });
export const reviewMediaParamsSchema = z.object({ mediaId: z.uuid() });

const reviewBody = requiredMultiLine(REVIEW_BODY_MAX);
const commentBody = requiredMultiLine(COMMENT_BODY_MAX);

export const reviewCreateBodySchema = z
  .object({
    mediaId: z.uuid(),
    body: reviewBody,
    containsSpoilers: z.boolean().default(false),
    /** Series and seasons only: how far the spoilers go. Needs `containsSpoilers`. */
    spoilerThroughMediaId: z.uuid().nullable().optional(),
    /**
     * The viewing this review is about. Omitted: your latest diary entry for
     * the work, if any. `null`: none.
     */
    diaryEntryId: z.uuid().nullable().optional(),
  })
  .strict();

/** Saving also refreshes the rating shown to your current rating. */
export const reviewUpdateBodySchema = z
  .object({
    body: reviewBody,
    containsSpoilers: z.boolean(),
    spoilerThroughMediaId: z.uuid().nullable(),
    diaryEntryId: z.uuid().nullable(),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to change' });

export const reviewGetQuerySchema = z.object({
  /** Asks for the text even behind a spoiler shield. */
  reveal: z.stringbool().default(false),
});

export const mediaReviewsQuerySchema = pageQuerySchema.extend({
  sort: z.enum(REVIEW_SORTS).default('popular'),
});

export const userReviewsQuerySchema = pageQuerySchema.extend({
  kind: z.enum(MEDIA_KINDS).optional(),
});

export const myReviewsQuerySchema = z.object({ mediaId: z.uuid() });

export const commentCreateBodySchema = z
  .object({
    body: commentBody,
    /** A top-level comment on the same review. */
    parentId: z.uuid().optional(),
  })
  .strict();

export const commentUpdateBodySchema = z.object({ body: commentBody }).strict();

// ── Types ────────────────────────────────────────────────────────────────────

export type Review = z.infer<typeof reviewSchema>;
export type ReviewPage = z.infer<typeof reviewPageSchema>;
export type LikeResult = z.infer<typeof likeResultSchema>;
export type Comment = z.infer<typeof commentSchema>;
export type CommentPage = z.infer<typeof commentPageSchema>;
export type ReviewCreateBody = z.input<typeof reviewCreateBodySchema>;
export type ReviewUpdateBody = z.input<typeof reviewUpdateBodySchema>;
export type CommentCreateBody = z.input<typeof commentCreateBodySchema>;
