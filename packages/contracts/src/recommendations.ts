import { z } from 'zod';
import { RELATION_TYPES, mediaSummarySchema } from './media';
import { userSummarySchema } from './social';
import { STATS_CATEGORIES } from './statistics';
import { tasteTraitSchema } from './taste';

// ── Enums & limits ───────────────────────────────────────────────────────────

/** What a recommendation can rest on, strongest signal first (ADR-063). */
export const RECOMMENDATION_SOURCES = [
  'content',
  'neighbours',
  'following',
  'related',
  'popular',
] as const;
export type RecommendationSource = (typeof RECOMMENDATION_SOURCES)[number];

/** What a person can say about a pick: not now, not for me, or I have already seen it. */
export const RECOMMENDATION_FEEDBACK = ['dismissed', 'not_interested', 'already_seen'] as const;
export type RecommendationFeedback = (typeof RECOMMENDATION_FEEDBACK)[number];

/** Picks are not made from fewer titles than this (the same as a taste profile). */
export const RECOMMENDATION_MIN_TITLES = 5;
export const RECOMMENDATION_DEFAULT = 24;
export const RECOMMENDATION_MAX = 48;
/** How many reasons a pick shows. */
export const RECOMMENDATION_REASONS = 3;
export const HIDDEN_PICKS_MAX = 100;

// ── Requests ─────────────────────────────────────────────────────────────────

export const recommendationQuerySchema = z.object({
  kind: z.enum(STATS_CATEGORIES).optional(),
  limit: z.coerce.number().int().min(1).max(RECOMMENDATION_MAX).default(RECOMMENDATION_DEFAULT),
});

export const recommendationParamsSchema = z.object({ mediaId: z.uuid() });

export const recommendationFeedbackBodySchema = z.object({
  feedback: z.enum(RECOMMENDATION_FEEDBACK),
});

export const hiddenPicksQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(HIDDEN_PICKS_MAX).default(50),
});

// ── Results ──────────────────────────────────────────────────────────────────

/**
 * Why a work was picked. People are named only as the viewer may see them, and are looked up
 * when the list is read, so a person who has since closed their ratings is never named.
 */
export const recommendationReasonSchema = z.discriminatedUnion('type', [
  /** The work has a trait the viewer's taste leans towards (a genre, a director, a decade…). */
  z.object({ type: z.literal('trait'), trait: tasteTraitSchema }),
  /** It is related to something the viewer loved (a sequel, a remake, a soundtrack). */
  z.object({
    type: z.literal('related'),
    relation: z.enum(RELATION_TYPES),
    /**
     * `pick_is`: the pick is `relation` of the work they loved (a sequel of it); `loved_is`: the
     * work they loved is `relation` of the pick (it is the film that came before).
     */
    role: z.enum(['pick_is', 'loved_is']),
    /** The work they loved. */
    media: mediaSummarySchema,
    /** Their rating of that work (10–100), or null for a like. */
    rating: z.number().int().nullable(),
  }),
  /** People whose taste is close to the viewer's loved it. */
  z.object({ type: z.literal('neighbours'), count: z.number().int() }),
  /** People the viewer follows loved it. */
  z.object({
    type: z.literal('following'),
    count: z.number().int(),
    sample: z.array(userSummarySchema),
  }),
  /** Nothing personal to go on: it is well rated. */
  z.object({
    type: z.literal('popular'),
    average: z.number().nullable(),
    ratings: z.number().int(),
  }),
]);

export const recommendationSchema = z.object({
  media: mediaSummarySchema,
  category: z.enum(STATS_CATEGORIES),
  /** Out of 5, or null with no ratings. */
  ratingAverage: z.number().nullable(),
  ratingCount: z.number().int(),
  sources: z.array(z.enum(RECOMMENDATION_SOURCES)),
  reasons: z.array(recommendationReasonSchema),
});

export const recommendationsSchema = z.object({
  /** The viewer has enough titles to be picked for (`need`); otherwise the list is what is well rated. */
  ready: z.boolean(),
  need: z.number().int(),
  titles: z.number().int(),
  kind: z.enum(STATS_CATEGORIES).nullable(),
  /** How many of `items` were picked for the viewer, the rest being well-rated works that fill the page. */
  personal: z.number().int(),
  items: z.array(recommendationSchema),
});

export const recommendationFeedbackSchema = z.object({
  mediaId: z.uuid(),
  feedback: z.enum(RECOMMENDATION_FEEDBACK),
});

export const hiddenPickSchema = z.object({
  media: mediaSummarySchema,
  feedback: z.enum(RECOMMENDATION_FEEDBACK),
  at: z.iso.datetime(),
});

export const hiddenPicksSchema = z.object({
  total: z.number().int(),
  items: z.array(hiddenPickSchema),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type RecommendationReason = z.infer<typeof recommendationReasonSchema>;
export type Recommendation = z.infer<typeof recommendationSchema>;
export type Recommendations = z.infer<typeof recommendationsSchema>;
export type RecommendationQuery = z.infer<typeof recommendationQuerySchema>;
export type HiddenPick = z.infer<typeof hiddenPickSchema>;
export type HiddenPicks = z.infer<typeof hiddenPicksSchema>;
