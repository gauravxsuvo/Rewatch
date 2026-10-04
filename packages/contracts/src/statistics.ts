import { z } from 'zod';
import { RATING_BUCKETS } from './tracking';

// ── Enums & limits ───────────────────────────────────────────────────────────

/**
 * Statistics split what people watched and listened to into four exclusive
 * categories so every figure adds up: an anime film or series counts as `anime`,
 * not as a film or a series (ADR-049). Episodes belong to their series' category,
 * tracks to their album's.
 */
export const STATS_CATEGORIES = ['film', 'series', 'anime', 'album'] as const;
export type StatsCategory = (typeof STATS_CATEGORIES)[number];

/** Kinds of precomputed figure in `user_feature_stats`. */
export const STATS_FEATURES = [
  'total',
  'rating',
  'genre',
  'format',
  'decade',
  'director',
  'creator',
  'actor',
  'artist',
] as const;
export type StatsFeature = (typeof STATS_FEATURES)[number];

/** The ranked lists, in the order the page shows them. */
export const STATS_LISTS = ['genre', 'format', 'director', 'creator', 'actor', 'artist'] as const;
export type StatsList = (typeof STATS_LISTS)[number];

/** Only the first N billed cast of a work are counted as its actors. */
export const STATS_CAST_DEPTH = 5;
/** A list ranked by rating only includes people, genres… rated on at least this many works. */
export const STATS_MIN_RATED = 3;
export const STATS_TOP_DEFAULT = 10;
export const STATS_TOP_MAX = 25;
/** Years a statistics page can be asked for. */
export const STATS_FIRST_YEAR = 1900;
export const STATS_LAST_YEAR = 2100;

export const STATS_RANKS = ['watched', 'rating'] as const;
export type StatsRank = (typeof STATS_RANKS)[number];

// ── Requests ─────────────────────────────────────────────────────────────────

const periodSchema = z
  .string()
  .regex(/^(all|\d{4})$/, 'Use "all" or a year such as 2025')
  .refine(
    (value) =>
      value === 'all' || (Number(value) >= STATS_FIRST_YEAR && Number(value) <= STATS_LAST_YEAR),
    'That year is out of range',
  );

export const statsQuerySchema = z.object({
  period: periodSchema.default('all'),
  kind: z.enum(STATS_CATEGORIES).optional(),
  rank: z.enum(STATS_RANKS).default('watched'),
  limit: z.coerce.number().int().min(1).max(STATS_TOP_MAX).default(STATS_TOP_DEFAULT),
});

// ── Results ──────────────────────────────────────────────────────────────────

/** A genre, a decade or a person with how many works of the period belong to it. */
export const statsEntrySchema = z.object({
  /** Genre id, person id or decade start (`1990`). */
  key: z.string(),
  label: z.string(),
  /** Genre or person slug; null for decades. */
  slug: z.string().nullable(),
  /** People only: where the page lives (`artist` for music). */
  domain: z.enum(['music', 'screen']).nullable(),
  imageUrl: z.string().nullable(),
  works: z.number().int(),
  /** Works of this entry the person rated; null when their ratings are not visible to the viewer. */
  ratedCount: z.number().int().nullable(),
  /** Average rating out of 5, two decimals; null when there is none or it is not visible. */
  average: z.number().nullable(),
});

export const statsCategoryTotalSchema = z.object({
  kind: z.enum(STATS_CATEGORIES),
  works: z.number().int(),
  minutes: z.number().int(),
});

export const statsOverviewSchema = z.object({
  /** Distinct films, series and albums watched or listened to in the period. */
  works: z.number().int(),
  /** Viewings of them, rewatches included. */
  viewings: z.number().int(),
  /** Viewings marked as repeats. */
  rewatches: z.number().int(),
  /** Episodes watched. */
  episodes: z.number().int(),
  /** Tracks listened to on their own. */
  tracks: z.number().int(),
  minutes: z.number().int(),
  ratedCount: z.number().int().nullable(),
  average: z.number().nullable(),
  /** The split by category, whatever the kind filter. */
  byKind: z.array(statsCategoryTotalSchema),
});

export const statsPointSchema = z.object({
  /** `2025-03` (a month) or `2025` (a year). */
  at: z.string(),
  titles: z.number().int(),
  parts: z.number().int(),
  minutes: z.number().int(),
});

export const statsTrendSchema = z.object({
  unit: z.enum(['month', 'year']),
  points: z.array(statsPointSchema),
});

export const statsRatingsSchema = z.object({
  count: z.number().int(),
  average: z.number().nullable(),
  /** `RATING_BUCKETS` counts, half a star first. */
  histogram: z.array(z.number().int()).length(RATING_BUCKETS),
});

/** The person's current state, whatever the period (all-time view only). */
export const statsNowSchema = z.object({
  watching: z.number().int(),
  paused: z.number().int(),
  dropped: z.number().int(),
  /** Null when the viewer may not see the person's backlog. */
  backlog: z.number().int().nullable(),
  /** Null when the viewer may not see the person's ratings. */
  liked: z.number().int().nullable(),
});

export const statsSchema = z.object({
  username: z.string(),
  period: z.string(),
  kind: z.enum(STATS_CATEGORIES).nullable(),
  rank: z.enum(STATS_RANKS),
  /** Years with something in them, newest first. */
  years: z.array(z.string()),
  overview: statsOverviewSchema,
  trend: statsTrendSchema,
  /** Null when the viewer may not see the person's ratings. */
  ratings: statsRatingsSchema.nullable(),
  now: statsNowSchema.nullable(),
  top: z.object({
    genres: z.array(statsEntrySchema),
    formats: z.array(statsEntrySchema),
    directors: z.array(statsEntrySchema),
    creators: z.array(statsEntrySchema),
    actors: z.array(statsEntrySchema),
    artists: z.array(statsEntrySchema),
    /** Every decade with something, oldest first. */
    decades: z.array(statsEntrySchema),
  }),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type StatsQuery = z.infer<typeof statsQuerySchema>;
export type StatsEntry = z.infer<typeof statsEntrySchema>;
export type StatsOverview = z.infer<typeof statsOverviewSchema>;
export type StatsPoint = z.infer<typeof statsPointSchema>;
export type StatsTrend = z.infer<typeof statsTrendSchema>;
export type StatsRatings = z.infer<typeof statsRatingsSchema>;
export type StatsNow = z.infer<typeof statsNowSchema>;
export type Stats = z.infer<typeof statsSchema>;
