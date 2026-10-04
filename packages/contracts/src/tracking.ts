import { z } from 'zod';
import { multiLine } from './fields';
import { MEDIA_KINDS, SLUGGED_KINDS, mediaSummarySchema } from './media';
import { pageQuerySchema, pageSchema } from './pagination';

// ── Enums & limits ───────────────────────────────────────────────────────────

/**
 * Where a user is with a work. Which of these a kind accepts is data
 * (`media_kinds.allowed_statuses`): films, episodes, albums and tracks only
 * have `completed` ("watched" / "listened"); series and seasons have all four.
 */
export const TRACK_STATUSES = ['in_progress', 'completed', 'paused', 'dropped'] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

/** Ratings are stored 10–100 in steps of 10, so the UI shows half-stars (ADR-008). */
export const RATING_STEP = 10;
export const RATING_MIN = 10;
export const RATING_MAX = 100;
/** Histogram buckets: index 0 = half a star … index 9 = five stars. */
export const RATING_BUCKETS = 10;

export const DIARY_NOTE_MAX = 500;
export const BACKLOG_NOTE_MAX = 280;
/** Bounds the work of reorders and rebalancing; far above what anyone queues. */
export const BACKLOG_MAX_ITEMS = 2000;

/** Kinds that can sit in a backlog ("want to watch / listen"); episodes and seasons cannot. */
export const BACKLOG_KINDS = SLUGGED_KINDS;

export const DIARY_SOURCES = ['manual', 'import', 'scrobble'] as const;
export type DiarySource = (typeof DIARY_SOURCES)[number];

export const TrackingErrorCode = {
  /** The status is not one this kind of work accepts. */
  InvalidStatus: 'invalid_status',
  /** Seasons and episodes are tracked by progress, not queued. */
  NotBacklogKind: 'not_backlog_kind',
  BacklogFull: 'backlog_full',
  /** A reorder referred to an item that is not in the backlog. */
  InvalidPlacement: 'invalid_placement',
  /** `through` is not an episode of this series or season. */
  InvalidProgress: 'invalid_progress',
} as const;

// ── Field rules ──────────────────────────────────────────────────────────────

/** A half-star rating: 10, 20 … 100. */
export const ratingSchema = z
  .number()
  .int()
  .min(RATING_MIN)
  .max(RATING_MAX)
  .refine((value) => value % RATING_STEP === 0, 'Ratings go in half-star steps');

const diaryNote = multiLine(DIARY_NOTE_MAX);
const backlogNote = multiLine(BACKLOG_NOTE_MAX);

const calendarDate = z.iso.date();

// ── Shapes ───────────────────────────────────────────────────────────────────

export const mediaProgressSchema = z.object({
  /** Episodes watched … */
  completed: z.number().int(),
  /** … out of those that have aired (specials do not count towards a series). */
  total: z.number().int(),
});

/** A viewer's own relationship with one work. */
export const mediaStateSchema = z.object({
  mediaId: z.uuid(),
  kind: z.enum(MEDIA_KINDS),
  /** `watch` or `listen`: the verb the UI uses for `completed`. */
  verb: z.enum(['watch', 'listen']),
  allowedStatuses: z.array(z.enum(TRACK_STATUSES)),
  status: z.enum(TRACK_STATUSES).nullable(),
  rating: z.number().int().nullable(),
  liked: z.boolean(),
  completionCount: z.number().int(),
  firstCompletedOn: calendarDate.nullable(),
  lastCompletedOn: calendarDate.nullable(),
  inBacklog: z.boolean(),
  /** Series and seasons only. */
  progress: mediaProgressSchema.nullable(),
});

export const progressChildSchema = mediaProgressSchema.extend({ id: z.uuid() });

export const mediaProgressDetailSchema = mediaProgressSchema.extend({
  /** Direct children (seasons of a series, episodes of a season) with any progress; the rest are 0. */
  children: z.array(progressChildSchema),
});

export const progressResultSchema = z.object({
  state: mediaStateSchema,
  progress: mediaProgressDetailSchema,
});

/** Aggregate numbers for a work. Ratings of every account count, whatever their privacy. */
export const mediaStatsSchema = z.object({
  mediaId: z.uuid(),
  ratingCount: z.number().int(),
  /** Out of 5 (e.g. 4.2), or null with no ratings. */
  ratingAverage: z.number().nullable(),
  /** `RATING_BUCKETS` counts, half-star first. */
  histogram: z.array(z.number().int()).length(RATING_BUCKETS),
  completedCount: z.number().int(),
  inProgressCount: z.number().int(),
  backlogCount: z.number().int(),
  likeCount: z.number().int(),
  /** Reviews published for this work. */
  reviewCount: z.number().int(),
});

export const diaryEntrySchema = z.object({
  id: z.uuid(),
  media: mediaSummarySchema,
  consumedOn: calendarDate,
  isRepeat: z.boolean(),
  /** Null when unrated or when the owner keeps ratings private from this viewer. */
  rating: z.number().int().nullable(),
  /** Null when the owner keeps ratings and likes private from this viewer. */
  liked: z.boolean().nullable(),
  note: z.string().nullable(),
  /** The review linked to this entry (a review is shown when the viewer may see the author's profile). */
  reviewId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});

export const diaryPageSchema = pageSchema(diaryEntrySchema);

export const diaryCreatedSchema = z.object({
  entry: diaryEntrySchema,
  state: mediaStateSchema,
});

export const ratedItemSchema = z.object({
  media: mediaSummarySchema,
  rating: z.number().int(),
  liked: z.boolean(),
  ratedAt: z.iso.datetime(),
});

export const ratingsPageSchema = pageSchema(ratedItemSchema);

export const backlogItemSchema = z.object({
  media: mediaSummarySchema,
  note: z.string().nullable(),
  addedAt: z.iso.datetime(),
});

export const backlogPageSchema = pageSchema(backlogItemSchema);

// ── Requests ─────────────────────────────────────────────────────────────────

export const trackedMediaParamsSchema = z.object({ mediaId: z.uuid() });
export const diaryEntryParamsSchema = z.object({ id: z.uuid() });

const atLeastOne = (body: object) => Object.keys(body).length > 0;
const NOTHING = { message: 'Nothing to change' };

/** Partial upsert; `null` clears a field. Clearing everything removes the state. */
export const mediaStateUpdateBodySchema = z
  .object({
    status: z.enum(TRACK_STATUSES).nullable(),
    rating: ratingSchema.nullable(),
    liked: z.boolean(),
  })
  .partial()
  .strict()
  .refine(atLeastOne, NOTHING);

export const progressUpdateBodySchema = z
  .object({
    mode: z.enum(['complete', 'clear']),
    /** With `complete`: only the episodes up to and including this one, in series order. */
    through: z.uuid().optional(),
  })
  .strict()
  .refine((body) => body.mode === 'complete' || body.through === undefined, {
    path: ['through'],
    message: 'Only valid when marking episodes as watched',
  });

export const diaryQuerySchema = pageQuerySchema.extend({
  kind: z.enum(MEDIA_KINDS).optional(),
  /** Calendar year of `consumedOn`. */
  year: z.coerce.number().int().min(1900).max(2200).optional(),
});

export const diaryCreateBodySchema = z
  .object({
    mediaId: z.uuid(),
    /** Defaults to today (UTC); future dates are refused. */
    consumedOn: calendarDate.optional(),
    /** Defaults to true when the work was already completed or logged before. */
    isRepeat: z.boolean().optional(),
    /** Absent keeps your current rating; a value (or null) sets (or clears) it. */
    rating: ratingSchema.nullable().optional(),
    /** Absent keeps your current like. */
    liked: z.boolean().optional(),
    note: diaryNote.optional(),
  })
  .strict();

/** Edits the entry itself; your current rating and like are changed through the media state. */
export const diaryUpdateBodySchema = z
  .object({
    consumedOn: calendarDate,
    isRepeat: z.boolean(),
    rating: ratingSchema.nullable(),
    liked: z.boolean(),
    note: diaryNote,
  })
  .partial()
  .strict()
  .refine(atLeastOne, NOTHING);

export const ratingsQuerySchema = pageQuerySchema.extend({
  kind: z.enum(MEDIA_KINDS).optional(),
  sort: z.enum(['recent', 'highest']).default('recent'),
});

export const BACKLOG_SORTS = ['position', 'added', 'release', 'popularity'] as const;

export const backlogQuerySchema = pageQuerySchema.extend({
  kind: z.enum(BACKLOG_KINDS).optional(),
  sort: z.enum(BACKLOG_SORTS).default('position'),
});

export const backlogAddBodySchema = z
  .object({
    mediaId: z.uuid(),
    note: backlogNote.optional(),
    /** Where in the queue it goes; the end by default. */
    to: z.enum(['first', 'last']).optional(),
  })
  .strict();

/**
 * Moves an item and/or edits its note. Place it with `after` and/or `before`
 * (the ids of neighbours already in the backlog) or with `to` for the extremes.
 */
export const backlogUpdateBodySchema = z
  .object({
    after: z.uuid(),
    before: z.uuid(),
    to: z.enum(['first', 'last']),
    note: backlogNote,
  })
  .partial()
  .strict()
  .refine(atLeastOne, NOTHING)
  .refine(
    (body) => body.to === undefined || (body.after === undefined && body.before === undefined),
    {
      path: ['to'],
      message: 'Use either to, or after / before',
    },
  );

// ── Types ────────────────────────────────────────────────────────────────────

export type MediaProgress = z.infer<typeof mediaProgressSchema>;
export type MediaState = z.infer<typeof mediaStateSchema>;
export type MediaStateUpdate = z.infer<typeof mediaStateUpdateBodySchema>;
export type MediaProgressDetail = z.infer<typeof mediaProgressDetailSchema>;
export type ProgressResult = z.infer<typeof progressResultSchema>;
export type ProgressUpdate = z.infer<typeof progressUpdateBodySchema>;
export type MediaStats = z.infer<typeof mediaStatsSchema>;
export type DiaryEntry = z.infer<typeof diaryEntrySchema>;
export type DiaryCreateBody = z.infer<typeof diaryCreateBodySchema>;
export type DiaryUpdateBody = z.infer<typeof diaryUpdateBodySchema>;
export type DiaryCreated = z.infer<typeof diaryCreatedSchema>;
export type RatedItem = z.infer<typeof ratedItemSchema>;
export type BacklogItem = z.infer<typeof backlogItemSchema>;
export type BacklogAddBody = z.infer<typeof backlogAddBodySchema>;
export type BacklogUpdateBody = z.infer<typeof backlogUpdateBodySchema>;
