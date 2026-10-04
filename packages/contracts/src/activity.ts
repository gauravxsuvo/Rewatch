import { z } from 'zod';
import { listSchema } from './lists';
import { MEDIA_KINDS, mediaSummarySchema, personSummarySchema } from './media';
import { pageQuerySchema, pageSchema } from './pagination';
import { reviewSchema } from './reviews';
import {
  FAVOURITE_CATEGORIES,
  favouriteItemSchema,
  userSummarySchema,
  usernameParamsSchema,
} from './social';
import { diaryEntrySchema } from './tracking';

// ── Enums & limits ───────────────────────────────────────────────────────────

/** What happened. The activity points at its subject; the subject's own rules decide who sees it. */
export const ACTIVITY_VERBS = [
  'logged',
  'rated',
  'reviewed',
  'created_list',
  'added_to_list',
  'favourited',
  'followed',
] as const;
export type ActivityVerb = (typeof ACTIVITY_VERBS)[number];

/** The groups a feed can be narrowed to (a list's creation and its additions are both "lists"). */
export const ACTIVITY_TYPES = [
  'logs',
  'ratings',
  'reviews',
  'lists',
  'favourites',
  'follows',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const ACTIVITY_TYPE_VERBS: Record<ActivityType, readonly ActivityVerb[]> = {
  logs: ['logged'],
  ratings: ['rated'],
  reviews: ['reviewed'],
  lists: ['created_list', 'added_to_list'],
  favourites: ['favourited'],
  follows: ['followed'],
};

/** Additions to the same list within one window fold into one activity ("added 12 albums"). */
export const ACTIVITY_WINDOW_HOURS = 6;
/** A log of something watched longer ago than this is a backfill and is not announced. */
export const ACTIVITY_BACKFILL_DAYS = 7;
/** How many added works a "added to a list" card previews. */
export const ACTIVITY_PREVIEW_SIZE = 4;

// ── Responses ────────────────────────────────────────────────────────────────

/** The work or person an addition, or a favourite, is about; exactly one is set. */
export const activityItemSchema = z.object({
  media: mediaSummarySchema.nullable(),
  person: personSummarySchema.nullable(),
});

const base = {
  id: z.uuid(),
  actor: userSummarySchema,
  /** When it happened, or last changed: a burst of additions moves to the time of the latest. */
  at: z.iso.datetime(),
  likeCount: z.number().int(),
  likedByMe: z.boolean(),
};

export const activitySchema = z.discriminatedUnion('verb', [
  z.object({ ...base, verb: z.literal('logged'), entry: diaryEntrySchema }),
  z.object({
    ...base,
    verb: z.literal('rated'),
    media: mediaSummarySchema,
    /** Their current rating, 10–100. */
    rating: z.number().int(),
  }),
  z.object({ ...base, verb: z.literal('reviewed'), review: reviewSchema }),
  z.object({ ...base, verb: z.literal('created_list'), list: listSchema }),
  z.object({
    ...base,
    verb: z.literal('added_to_list'),
    list: listSchema,
    /** How many they added in the burst (still in the list). */
    count: z.number().int(),
    /** The latest few, newest first. */
    items: z.array(activityItemSchema),
  }),
  z.object({
    ...base,
    verb: z.literal('favourited'),
    category: z.enum(FAVOURITE_CATEGORIES),
    /** The shelf as it is now. */
    items: z.array(favouriteItemSchema),
  }),
  z.object({ ...base, verb: z.literal('followed'), target: userSummarySchema }),
]);

export const activityPageSchema = pageSchema(activitySchema);

// ── Requests ─────────────────────────────────────────────────────────────────

export const activityParamsSchema = z.object({ id: z.uuid() });
export const userActivityParamsSchema = usernameParamsSchema;

export const activityQuerySchema = pageQuerySchema.extend({
  /** Only this kind of activity. */
  type: z.enum(ACTIVITY_TYPES).optional(),
  /** Only activity about this kind of work (lists, favourites and follows have none). */
  kind: z.enum(MEDIA_KINDS).optional(),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type Activity = z.infer<typeof activitySchema>;
export type ActivityItem = z.infer<typeof activityItemSchema>;
export type ActivityQuery = z.infer<typeof activityQuerySchema>;
