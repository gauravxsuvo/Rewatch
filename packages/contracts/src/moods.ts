import { z } from 'zod';
import { mediaSummarySchema } from './media';

// ── The vocabulary ───────────────────────────────────────────────────────────

/** The kinds of work a mood is offered for (anime is a format of films and series). */
export type MoodKind = 'film' | 'series' | 'album';

export type MoodDefinition = {
  slug: string;
  name: string;
  /** One line for the picker. */
  tagline: string;
  appliesTo: readonly MoodKind[];
  /**
   * Genres and formats that suggest this mood, by slug, from 0 to 1: how strongly a work with
   * that genre feels this way before anybody has said anything. A weak hint (below 0.6) only
   * counts together with another hint or a vote.
   */
  genres: Readonly<Record<string, number>>;
};

const SCREEN: readonly MoodKind[] = ['film', 'series'];
const ALL: readonly MoodKind[] = ['film', 'series', 'album'];

/**
 * The moods (ADR-062). Curated: the list, its wording and what each is made of are decided
 * here and seeded into `genres` (type `mood`) by migration `0014`; a test keeps the two
 * equal. A work gets a mood from its genres at first and from people's votes after that.
 */
export const MOODS: readonly MoodDefinition[] = [
  {
    slug: 'feel-good',
    name: 'Feel-good',
    tagline: 'Warm, light and easy to love',
    appliesTo: ALL,
    genres: {
      comedy: 1,
      family: 0.8,
      musical: 0.8,
      'slice-of-life': 0.8,
      animation: 0.4,
      romance: 0.4,
      pop: 0.6,
      funk: 0.8,
      soul: 0.5,
    },
  },
  {
    slug: 'cozy',
    name: 'Cozy',
    tagline: 'Soft blankets, low stakes, somewhere to settle',
    appliesTo: ALL,
    genres: {
      'slice-of-life': 1,
      family: 0.8,
      animation: 0.5,
      comedy: 0.4,
      romance: 0.3,
      fantasy: 0.3,
      folk: 0.8,
      jazz: 0.6,
      ambient: 0.6,
      soul: 0.5,
      indie: 0.4,
    },
  },
  {
    slug: 'funny',
    name: 'Funny',
    tagline: 'Built to make you laugh',
    appliesTo: SCREEN,
    genres: { comedy: 1 },
  },
  {
    slug: 'romantic',
    name: 'Romantic',
    tagline: 'For hearts that want company',
    appliesTo: ALL,
    genres: { romance: 1, musical: 0.3, drama: 0.3, soul: 0.6, 'r-and-b': 0.8, jazz: 0.4 },
  },
  {
    slug: 'heartbreaking',
    name: 'Heartbreaking',
    tagline: 'Keep tissues near',
    appliesTo: SCREEN,
    genres: { drama: 0.4, romance: 0.5, war: 0.6, history: 0.3 },
  },
  {
    slug: 'tense',
    name: 'Tense',
    tagline: 'Edge of the seat, held breath',
    appliesTo: SCREEN,
    genres: { thriller: 1, crime: 0.7, mystery: 0.7, horror: 0.5, war: 0.4, action: 0.3 },
  },
  {
    slug: 'scary',
    name: 'Scary',
    tagline: 'Lights on, probably',
    appliesTo: SCREEN,
    genres: { horror: 1, thriller: 0.4, mystery: 0.3 },
  },
  {
    slug: 'dark',
    name: 'Dark',
    tagline: 'Grim, heavy and unflinching',
    appliesTo: ALL,
    genres: {
      crime: 0.7,
      horror: 0.6,
      thriller: 0.6,
      war: 0.6,
      drama: 0.3,
      mystery: 0.3,
      metal: 0.8,
      punk: 0.5,
      experimental: 0.5,
      'hip-hop': 0.3,
      'art-rock': 0.4,
      alternative: 0.3,
    },
  },
  {
    slug: 'mind-bending',
    name: 'Mind-bending',
    tagline: 'Reality, rearranged',
    appliesTo: ALL,
    genres: {
      'science-fiction': 0.7,
      mystery: 0.6,
      thriller: 0.4,
      fantasy: 0.4,
      experimental: 0.7,
      'art-rock': 0.5,
      electronic: 0.3,
    },
  },
  {
    slug: 'epic',
    name: 'Epic',
    tagline: 'Big worlds, big stakes',
    appliesTo: ALL,
    genres: {
      adventure: 0.7,
      fantasy: 0.7,
      war: 0.6,
      history: 0.6,
      'science-fiction': 0.5,
      action: 0.4,
      classical: 0.6,
      soundtrack: 0.7,
    },
  },
  {
    slug: 'adrenaline',
    name: 'Adrenaline',
    tagline: 'Fast, loud, no time to breathe',
    appliesTo: ALL,
    genres: {
      action: 1,
      sports: 0.6,
      adventure: 0.5,
      thriller: 0.3,
      metal: 0.8,
      punk: 0.8,
      electronic: 0.7,
      'hip-hop': 0.5,
      rock: 0.4,
    },
  },
  {
    slug: 'thought-provoking',
    name: 'Thought-provoking',
    tagline: 'Leaves you with something to chew on',
    appliesTo: SCREEN,
    genres: { documentary: 0.9, history: 0.6, 'science-fiction': 0.5, drama: 0.4, mystery: 0.3 },
  },
  {
    slug: 'chill',
    name: 'Chill',
    tagline: 'Unwind, nothing demanded',
    appliesTo: ALL,
    genres: {
      ambient: 1,
      jazz: 0.8,
      folk: 0.6,
      classical: 0.6,
      soul: 0.5,
      indie: 0.5,
      electronic: 0.3,
      'slice-of-life': 0.6,
    },
  },
  {
    slug: 'energetic',
    name: 'Energetic',
    tagline: 'Turn it up and move',
    appliesTo: ['album'],
    genres: {
      punk: 1,
      funk: 0.9,
      'hip-hop': 0.8,
      electronic: 0.8,
      metal: 0.8,
      rock: 0.7,
      pop: 0.6,
    },
  },
  {
    slug: 'melancholy',
    name: 'Melancholy',
    tagline: 'Beautifully blue',
    appliesTo: ALL,
    genres: {
      blues: 1,
      indie: 0.6,
      folk: 0.5,
      alternative: 0.5,
      ambient: 0.4,
      'art-rock': 0.4,
      jazz: 0.3,
      soul: 0.3,
      drama: 0.4,
      romance: 0.3,
    },
  },
];

export const MOOD_SLUGS = MOODS.map((mood) => mood.slug);
export const moodBySlug = (slug: string): MoodDefinition | undefined =>
  MOODS.find((mood) => mood.slug === slug);

// ── Rules ────────────────────────────────────────────────────────────────────

/** A mood a work has from its genres alone is at most this strong: people's votes can beat it. */
export const MOOD_DERIVED_CAP = 0.7;
/** How much of a genre's hint counts (a hint of 1 on a work's first genre gives this). */
export const MOOD_DERIVED_SCALE = 0.6;
/** Votes needed before the crowd is as sure as a half: `votes / (votes + prior)`. */
export const MOOD_VOTE_PRIOR = 2;
/** A work is in a mood from this strength (two votes, or one vote and a hint of the genre). */
export const MOOD_MIN_SCORE = 0.35;
/** A person may tag a work with at most this many moods. */
export const MOOD_VOTES_PER_WORK = 5;

/** Moods are voted on by those who have rated, liked or finished the work. */
export const MOOD_PAGE_DEFAULT = 24;
export const MOOD_PAGE_MAX = 48;
/** How far down a mood a page may reach (the order moves with the hourly scores). */
export const MOOD_OFFSET_MAX = 480;

// ── Requests ─────────────────────────────────────────────────────────────────

export const moodKindSchema = z.enum(['film', 'series', 'anime', 'album']);

export const moodListQuerySchema = z.object({ kind: moodKindSchema.optional() });

export const moodParamsSchema = z.object({ slug: z.string().min(1).max(60) });

export const moodPageQuerySchema = z.object({
  kind: moodKindSchema.optional(),
  /** `hide` (the default) leaves out what you have watched, hidden or queued; `show` keeps it. */
  seen: z.enum(['hide', 'show']).default('hide'),
  limit: z.coerce.number().int().min(1).max(MOOD_PAGE_MAX).default(MOOD_PAGE_DEFAULT),
  offset: z.coerce.number().int().min(0).max(MOOD_OFFSET_MAX).default(0),
});

export const workMoodParamsSchema = z.object({
  id: z.uuid(),
  slug: z.string().min(1).max(60),
});

// ── Results ──────────────────────────────────────────────────────────────────

export const moodSchema = z.object({
  slug: z.string(),
  name: z.string(),
  tagline: z.string(),
  appliesTo: z.array(z.enum(['film', 'series', 'album'])),
});

export const moodListSchema = z.object({
  items: z.array(moodSchema.extend({ works: z.number().int() })),
});

/** A work in a mood: how strongly it fits and what that rests on. */
export const moodWorkSchema = z.object({
  media: mediaSummarySchema,
  /** 0–100: how strongly the work fits the mood. */
  fit: z.number().int(),
  /** People who tagged it with this mood. */
  votes: z.number().int(),
  /** Out of 5, or null with no ratings. */
  ratingAverage: z.number().nullable(),
  ratingCount: z.number().int(),
});

export const moodPageSchema = z.object({
  mood: moodSchema,
  kind: moodKindSchema.nullable(),
  /** Whether what you have watched, hidden or queued was left out. */
  hidingSeen: z.boolean(),
  items: z.array(moodWorkSchema),
  hasMore: z.boolean(),
});

/** What a work feels like: the moods it has, and the viewer's own votes. */
export const workMoodsSchema = z.object({
  items: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      fit: z.number().int(),
      votes: z.number().int(),
      /** Whether the viewer tagged it (false when signed out). */
      mine: z.boolean(),
    }),
  ),
  /** The moods that can be given to this work (for the voting chips). */
  available: z.array(moodSchema),
  /** Whether the viewer may tag it: signed in, and rated, liked or finished it. */
  canVote: z.boolean(),
  /** Why not, when they cannot. */
  reason: z.enum(['signed_out', 'not_seen']).nullable(),
  /** The viewer's moods on this work, and how many they may give. */
  mine: z.number().int(),
  limit: z.number().int(),
});

export type Mood = z.infer<typeof moodSchema>;
export type MoodList = z.infer<typeof moodListSchema>;
export type MoodWork = z.infer<typeof moodWorkSchema>;
export type MoodPage = z.infer<typeof moodPageSchema>;
export type WorkMoods = z.infer<typeof workMoodsSchema>;
