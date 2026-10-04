import { z } from 'zod';
import { listSchema } from './lists';
import { mediaSummarySchema } from './media';
import { pageQuerySchema } from './pagination';
import { reviewHitSchema } from './search';
import { userSummarySchema } from './social';

// ── Enums & limits ───────────────────────────────────────────────────────────

/**
 * The sections of Explore (ADR-047). Each is its own request so a slow one never
 * holds the page back; `following` needs an account.
 */
export const EXPLORE_SECTIONS = [
  'trending',
  'new',
  'popular',
  'acclaimed',
  'gems',
  'following',
  'lists',
  'reviews',
] as const;
export type ExploreSection = (typeof EXPLORE_SECTIONS)[number];

/** The sections that list works, as opposed to lists and reviews. */
export const WORK_SECTIONS = [
  'trending',
  'new',
  'popular',
  'acclaimed',
  'gems',
  'following',
] as const;
export type WorkSection = (typeof WORK_SECTIONS)[number];

/** Explore narrows to a kind of work; anime is a format of series and films, not a kind. */
export const EXPLORE_KINDS = ['film', 'series', 'anime', 'album'] as const;
export type ExploreKind = (typeof EXPLORE_KINDS)[number];

export const EXPLORE_LIMIT_MAX = 24;
/** "New releases" covers this many days back. */
export const NEW_RELEASE_DAYS = 45;
/** "Popular with people you follow" looks this many days back. */
export const FOLLOWING_WINDOW_DAYS = 30;
/** "Popular reviews" looks this many days back. */
export const POPULAR_REVIEW_DAYS = 30;
/** A work needs this many ratings to be called acclaimed or a hidden gem. */
export const ACCLAIM_MIN_RATINGS = 3;

// ── Requests ─────────────────────────────────────────────────────────────────

export const exploreParamsSchema = z.object({ section: z.enum(EXPLORE_SECTIONS) });

export const exploreQuerySchema = z.object({
  kind: z.enum(EXPLORE_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(EXPLORE_LIMIT_MAX).default(12),
});

// ── Results ──────────────────────────────────────────────────────────────────

/** A work in a section, with the numbers behind its place. */
export const exploreWorkSchema = z.object({
  media: mediaSummarySchema,
  /** Out of 5, or null with no ratings. */
  ratingAverage: z.number().nullable(),
  ratingCount: z.number().int(),
  /** `following` only: how many of the people you follow, and up to three of them. */
  friends: z.object({ count: z.number().int(), sample: z.array(userSummarySchema) }).nullable(),
});

export const exploreWorksSchema = z.object({
  section: z.enum(WORK_SECTIONS),
  items: z.array(exploreWorkSchema),
});

export const exploreListsSchema = z.object({
  section: z.literal('lists'),
  items: z.array(listSchema),
});

export const exploreReviewsSchema = z.object({
  section: z.literal('reviews'),
  items: z.array(reviewHitSchema),
});

export const exploreSectionSchema = z.union([
  exploreWorksSchema,
  exploreListsSchema,
  exploreReviewsSchema,
]);

export const browseQuerySchema = pageQuerySchema;

// ── Types ────────────────────────────────────────────────────────────────────

export type ExploreWork = z.infer<typeof exploreWorkSchema>;
export type ExploreWorks = z.infer<typeof exploreWorksSchema>;
export type ExploreLists = z.infer<typeof exploreListsSchema>;
export type ExploreReviews = z.infer<typeof exploreReviewsSchema>;
export type ExploreSectionResult = z.infer<typeof exploreSectionSchema>;
