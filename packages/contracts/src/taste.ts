import { z } from 'zod';
import { mediaSummarySchema } from './media';
import { userSummarySchema } from './social';
import { STATS_CATEGORIES } from './statistics';

// ── Enums & limits ───────────────────────────────────────────────────────────

/**
 * What a person's taste is made of (ADR-057): the kind of thing they watch and
 * listen to (`kind` is one of the four statistics categories), its genres and
 * formats, the decades it comes from, and the people behind it.
 */
export const TASTE_TYPES = [
  'kind',
  'genre',
  'format',
  'decade',
  'director',
  'creator',
  'actor',
  'artist',
] as const;
export type TasteType = (typeof TASTE_TYPES)[number];

/** How many traits of each type are kept for a person (the strongest). */
export const TASTE_TRAIT_LIMITS: Record<TasteType, number> = {
  kind: 4,
  genre: 24,
  format: 8,
  decade: 14,
  director: 30,
  creator: 30,
  actor: 40,
  artist: 40,
};

/** Taste is not read from fewer titles than this: on either side of a match. */
export const TASTE_MIN_TITLES = 5;
/** A person (director, actor…) is part of someone's taste from this many of their titles. */
export const TASTE_MIN_PERSON_WORKS = 2;

/** A title is loved when it is rated at least this high (four stars) or liked. */
export const TASTE_LOVE_RATING = 80;

/** The three parts of a match, in the order they are shown. */
export const TASTE_COMPONENTS = ['features', 'ratings', 'loves'] as const;
export type TasteComponent = (typeof TASTE_COMPONENTS)[number];

/** People with a lower score are not suggested: "people with your taste" should be people with your taste. */
export const TASTE_PEOPLE_MIN_SCORE = 20;
export const TASTE_PEOPLE_DEFAULT = 12;
export const TASTE_PEOPLE_MAX = 30;

// ── Requests ─────────────────────────────────────────────────────────────────

export const tastePeopleQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(TASTE_PEOPLE_MAX).default(TASTE_PEOPLE_DEFAULT),
});

// ── Results ──────────────────────────────────────────────────────────────────

/** One thread of a person's taste: a genre, a decade, a director… with how strong it is. */
export const tasteTraitSchema = z.object({
  type: z.enum(TASTE_TYPES),
  /** Genre id, person id, decade start (`1990`) or kind (`film`). */
  key: z.string(),
  label: z.string(),
  /** Genre or person slug; null for decades and kinds. */
  slug: z.string().nullable(),
  /** People only: where the page lives (`music` for artists). */
  domain: z.enum(['music', 'screen']).nullable(),
  imageUrl: z.string().nullable(),
  /** 1–100: how strong, relative to the strongest trait of the same type. */
  strength: z.number().int().min(1).max(100),
  /** Titles of this trait the person has watched or listened to. */
  works: z.number().int(),
  /** Average rating out of 5 (two decimals) of those titles they rated; null if none. */
  average: z.number().nullable(),
});

export const tasteProfileSchema = z.object({
  username: z.string(),
  /** Enough titles to say anything (`TASTE_MIN_TITLES`). */
  ready: z.boolean(),
  /** The titles this is read from, and how many of them are rated. */
  titles: z.number().int(),
  rated: z.number().int(),
  /** When the profile was last worked out; null before the first time. */
  computedAt: z.iso.datetime().nullable(),
  /** The kinds of thing they watch and listen to, strongest first. */
  mix: z.array(tasteTraitSchema),
  traits: z.object({
    genres: z.array(tasteTraitSchema),
    formats: z.array(tasteTraitSchema),
    decades: z.array(tasteTraitSchema),
    directors: z.array(tasteTraitSchema),
    creators: z.array(tasteTraitSchema),
    actors: z.array(tasteTraitSchema),
    artists: z.array(tasteTraitSchema),
  }),
});

/** A title the two of them both love or rate differently, with each person's rating (10–100). */
export const tasteSharedTitleSchema = z.object({
  media: mediaSummarySchema,
  you: z.number().int().nullable(),
  them: z.number().int().nullable(),
});

export const tasteComponentSchema = z.object({
  key: z.enum(TASTE_COMPONENTS),
  /** 0–100 (ratings go down to -100 for opposite opinions); null when there is nothing to compare. */
  value: z.number().int().min(-100).max(100).nullable(),
  /** How much this part counts towards the score when it is fully backed by evidence (sums to 1). */
  weight: z.number(),
  /** 0–1: how much evidence backs it (more shared titles, more confidence). */
  confidence: z.number(),
});

export const TASTE_MATCH_STATUSES = ['ready', 'you_need_more', 'they_need_more'] as const;

export const tasteMatchSchema = z.object({
  username: z.string(),
  status: z.enum(TASTE_MATCH_STATUSES),
  /** `TASTE_MIN_TITLES`, for the message a person gets when it is not ready. */
  need: z.number().int(),
  yourTitles: z.number().int(),
  theirTitles: z.number().int(),
  /** 0–100; null unless `status` is `ready`. */
  score: z.number().int().min(0).max(100).nullable(),
  /** 0–1: how much evidence backs the score; low means an early read. */
  confidence: z.number(),
  components: z.array(tasteComponentSchema),
  /** Titles both of them rated. */
  coRated: z.number().int(),
  /** Titles both love (four stars or more, or liked); the first few are in `sharedLoves`. */
  lovedTogether: z.number().int(),
  sharedLoves: z.array(tasteSharedTitleSchema),
  /** Titles they rated far apart, the widest gap first. */
  disagreements: z.array(tasteSharedTitleSchema),
  /** What both of them lean towards. */
  sharedTraits: z.array(tasteTraitSchema),
  /** What strongly marks them and not you, and the other way round. */
  theirs: z.array(tasteTraitSchema),
  yours: z.array(tasteTraitSchema),
});

export const tastePersonSchema = z.object({
  user: userSummarySchema,
  score: z.number().int().min(0).max(100),
  confidence: z.number(),
  coRated: z.number().int(),
  lovedTogether: z.number().int(),
  /** What they have in common, as a few words (`Science Fiction`, `Denis Villeneuve`). */
  traits: z.array(z.string()),
  computedAt: z.iso.datetime(),
});

export const tastePeopleSchema = z.object({
  /** The viewer has enough titles for anyone to be matched with them. */
  ready: z.boolean(),
  need: z.number().int(),
  titles: z.number().int(),
  items: z.array(tastePersonSchema),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type TasteTrait = z.infer<typeof tasteTraitSchema>;
export type TasteProfile = z.infer<typeof tasteProfileSchema>;
export type TasteSharedTitle = z.infer<typeof tasteSharedTitleSchema>;
export type TasteComponentResult = z.infer<typeof tasteComponentSchema>;
export type TasteMatch = z.infer<typeof tasteMatchSchema>;
export type TastePerson = z.infer<typeof tastePersonSchema>;
export type TastePeople = z.infer<typeof tastePeopleSchema>;
export type TastePeopleQuery = z.infer<typeof tastePeopleQuerySchema>;

/** The kinds of a person's mix are the statistics categories. */
export const TASTE_KINDS = STATS_CATEGORIES;
