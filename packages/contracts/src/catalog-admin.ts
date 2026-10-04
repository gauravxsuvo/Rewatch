import { z } from 'zod';
import { mediaSummarySchema, personSummarySchema } from './media';
import { pageSchema } from './pagination';
import { searchTextSchema } from './search';
import { userSummarySchema } from './social';

// ── Enums & limits ───────────────────────────────────────────────────────────

/** What the merge tool can merge: top-level works (their children come along) and people. */
export const MERGE_ENTITIES = ['media', 'person'] as const;
export type MergeEntity = (typeof MERGE_ENTITIES)[number];

export const MERGE_NOTE_MAX = 500;

export const CatalogMergeErrorCode = {
  /** Different kinds, a child, an already merged row, the same row twice. */
  NotMergeable: 'not_mergeable',
  /** Another merge is running; try again in a moment. */
  Busy: 'merge_busy',
} as const;

// ── Requests ─────────────────────────────────────────────────────────────────

export const mergeEntityParamsSchema = z.object({ entity: z.enum(MERGE_ENTITIES) });

export const mergePairSchema = z.object({
  /** The duplicate: it stays as a redirect. */
  fromId: z.uuid(),
  /** The survivor. */
  intoId: z.uuid(),
});

export const mergeBodySchema = mergePairSchema.extend({
  note: z.string().trim().max(MERGE_NOTE_MAX).optional(),
});

export const mergeSimilarQuerySchema = z.object({
  id: z.uuid(),
});

export const mergeFindQuerySchema = z.object({
  q: searchTextSchema,
});

export const mergeLogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).max(256).optional(),
});

// ── Results ──────────────────────────────────────────────────────────────────

/** What a merge moves, and where two things for the same person collide. */
export const mergeCountsSchema = z.object({
  /** People with a rating, status or like on either. */
  trackers: z.number().int(),
  diaryEntries: z.number().int(),
  backlogItems: z.number().int(),
  favourites: z.number().int(),
  reviews: z.number().int(),
  /** Discussions about the duplicate (they move to the survivor). */
  discussions: z.number().int(),
  listItems: z.number().int(),
  activities: z.number().int(),
  credits: z.number().int(),
  /** Seasons, episodes, discs and tracks that exist on both and are merged one by one. */
  matchedChildren: z.number().int(),
  /** Children only the duplicate has; they move under the survivor. */
  movedChildren: z.number().int(),
  /** Reviewers of both: the older review is deleted. */
  reviewCollisions: z.number().int(),
  /** People who rated or tracked both: the newer rating and the further status win. */
  trackerCollisions: z.number().int(),
  /** Lists that hold both: the duplicate's entry is dropped. */
  listCollisions: z.number().int(),
});

export const mergeCandidateSchema = z.discriminatedUnion('entity', [
  z.object({ entity: z.literal('media'), media: mediaSummarySchema }),
  z.object({ entity: z.literal('person'), person: personSummarySchema }),
]);

export const mergePreviewSchema = z.object({
  entity: z.enum(MERGE_ENTITIES),
  from: mergeCandidateSchema,
  into: mergeCandidateSchema,
  counts: mergeCountsSchema,
});

export const mergeResultSchema = z.object({
  id: z.uuid(),
  entity: z.enum(MERGE_ENTITIES),
  intoId: z.uuid(),
  counts: mergeCountsSchema,
});

export const mergeSimilarSchema = z.object({
  entity: z.enum(MERGE_ENTITIES),
  items: z.array(mergeCandidateSchema),
});

export const mergeLogEntrySchema = z.object({
  id: z.uuid(),
  entity: z.enum(MERGE_ENTITIES),
  fromId: z.uuid(),
  intoId: z.uuid(),
  fromTitle: z.string(),
  intoTitle: z.string(),
  actor: userSummarySchema.nullable(),
  note: z.string().nullable(),
  counts: z.record(z.string(), z.number()),
  createdAt: z.iso.datetime(),
});

export const mergeLogPageSchema = pageSchema(mergeLogEntrySchema);

// ── Types ────────────────────────────────────────────────────────────────────

export type MergeCounts = z.infer<typeof mergeCountsSchema>;
export type MergeCandidate = z.infer<typeof mergeCandidateSchema>;
export type MergePreview = z.infer<typeof mergePreviewSchema>;
export type MergeResult = z.infer<typeof mergeResultSchema>;
export type MergeLogEntry = z.infer<typeof mergeLogEntrySchema>;
