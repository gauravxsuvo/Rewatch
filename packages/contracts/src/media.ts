import { z } from 'zod';
import { pageSchema } from './pagination';

// ── Catalog enums ────────────────────────────────────────────────────────────

/**
 * Structural kinds (ADR-005). Hierarchy: series → season → episode, album → track.
 * "Anime" and "documentary" are formats (genres of type `format`), not kinds (ADR-007).
 */
export const MEDIA_KINDS = ['film', 'series', 'season', 'episode', 'album', 'track'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Kinds with their own public page addressed by slug (`/film/arrival`). */
export const SLUGGED_KINDS = ['film', 'series', 'album', 'track'] as const;
export type SluggedKind = (typeof SLUGGED_KINDS)[number];

export const MEDIA_STATUSES = ['announced', 'released', 'airing', 'ended', 'canceled'] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

export const GENRE_TYPES = ['genre', 'format', 'mood', 'theme'] as const;
export type GenreType = (typeof GENRE_TYPES)[number];

export const PERSON_KINDS = ['person', 'group'] as const;
export type PersonKind = (typeof PERSON_KINDS)[number];

export const CREDIT_ROLES = [
  'director',
  'creator',
  'writer',
  'cast',
  'composer',
  'producer',
  'cinematographer',
  'editor',
  'artist',
  'featured_artist',
  'songwriter',
  'performer',
  'studio',
] as const;
export type CreditRole = (typeof CREDIT_ROLES)[number];

/** Roles that make someone a musician; a person with mostly these is shown as an artist. */
export const MUSIC_ROLES: readonly CreditRole[] = [
  'artist',
  'featured_artist',
  'songwriter',
  'performer',
];

export const RELATION_TYPES = [
  'sequel_of',
  'prequel_of',
  'adaptation_of',
  'remake_of',
  'spin_off_of',
  'soundtrack_of',
  'appears_on',
  'version_of',
  'related',
] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

/** Metadata sources. `fixture` is the offline curated catalog (ADR-014). */
export const CATALOG_PROVIDERS = ['fixture', 'tmdb', 'anilist', 'musicbrainz'] as const;
export type CatalogProvider = (typeof CATALOG_PROVIDERS)[number];

/** Top-level kinds that can be imported directly (children come with their parent). */
export const IMPORTABLE_KINDS = ['film', 'series', 'album'] as const;
export type ImportableKind = (typeof IMPORTABLE_KINDS)[number];

/** Where a person's request to add a work from a provider stands (ADR-045). */
export const CATALOG_REQUEST_STATUSES = ['queued', 'imported', 'skipped', 'failed'] as const;
export type CatalogRequestStatus = (typeof CATALOG_REQUEST_STATUSES)[number];

/** Orders for browsing works: release date, engagement, Bayesian average rating (ADR-046). */
export const MEDIA_SORTS = ['newest', 'popular', 'rating'] as const;
export type MediaSort = (typeof MEDIA_SORTS)[number];

/**
 * Age certifications as the catalog keeps them: film (the MPA's) and television (the TV Parental
 * Guidelines). A work has at most one; many have none, and are left out of an age filter.
 */
export const CONTENT_RATINGS = [
  'G',
  'PG',
  'PG-13',
  'R',
  'NC-17',
  'TV-Y',
  'TV-Y7',
  'TV-G',
  'TV-PG',
  'TV-14',
  'TV-MA',
] as const;
export type ContentRating = (typeof CONTENT_RATINGS)[number];

/**
 * What a viewer filters by. Film and television certify on two scales, so each choice stands for
 * the certifications that mean the same to a viewer ("R" holds R and TV-MA).
 */
export const AGE_CHOICES = ['g', 'pg', 'pg13', 'r', 'nc17'] as const;
export type AgeChoice = (typeof AGE_CHOICES)[number];

export const AGE_CHOICE_RATINGS: Record<AgeChoice, readonly ContentRating[]> = {
  g: ['G', 'TV-Y', 'TV-G'],
  pg: ['PG', 'TV-Y7', 'TV-PG'],
  pg13: ['PG-13', 'TV-14'],
  r: ['R', 'TV-MA'],
  nc17: ['NC-17'],
};

/** Lyrics of an album or song: marked explicit (`yes`), or known to be clean (`no`). */
export const EXPLICIT_CHOICES = ['yes', 'no'] as const;
export type ExplicitChoice = (typeof EXPLICIT_CHOICES)[number];

/** `1990` means 1990–1999. */
export const decadeSchema = z.coerce
  .number()
  .int()
  .min(1900)
  .max(2020)
  .refine((year) => year % 10 === 0, 'A decade starts in a year ending in 0');

// ── Shared shapes ────────────────────────────────────────────────────────────

/** ISO 639 language code as the catalog keeps it: `en`, `ja`, or three letters where there is no short one. */
export const languageSchema = z.string().regex(/^[a-z]{2,3}$/, 'Invalid language');

/** One or more age choices, comma separated (`pg,pg13`). */
export const ageChoiceListSchema = z
  .string()
  .transform((value) => [
    ...new Set(
      value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ])
  .pipe(z.array(z.enum(AGE_CHOICES)).min(1).max(AGE_CHOICES.length));

/**
 * What narrows works beyond kind and genre: the original language, the age rating (several
 * choices are alternatives), and the lyrics. Shared by browsing and searching.
 */
export const workFilterShape = {
  language: languageSchema.optional(),
  rated: ageChoiceListSchema.optional(),
  explicit: z.enum(EXPLICIT_CHOICES).optional(),
};

export const slugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid slug');

/**
 * Where a media item lives on the web: its slugged ancestor (or itself) plus the
 * child positions below it: `{ kind: 'series', slug: 'severance', path: [1, 2] }`
 * is season 1, episode 2. Clients build URLs from this; the API never emits URLs.
 */
export const mediaAddressSchema = z.object({
  kind: z.enum(SLUGGED_KINDS),
  slug: z.string(),
  path: z.array(z.number().int()),
});

export const genreSchema = z.object({
  slug: z.string(),
  name: z.string(),
  type: z.enum(GENRE_TYPES),
});

export const mediaSummarySchema = z.object({
  id: z.uuid(),
  kind: z.enum(MEDIA_KINDS),
  title: z.string(),
  releaseDate: z.iso.date().nullable(),
  releaseYear: z.number().int().nullable(),
  posterUrl: z.string().nullable(),
  /** Season / episode / track number within the parent. */
  position: z.number().int().nullable(),
  /** Director(s), creator(s) or primary artist(s), for cards. */
  byline: z.string().nullable(),
  address: mediaAddressSchema,
  /**
   * Lyrics, for albums and songs only: `true` explicit, `false` known clean, `null` not known.
   * Left out for every other kind.
   */
  explicit: z.boolean().nullable().optional(),
});

export const genreListSchema = z.object({
  items: z.array(genreSchema.extend({ appliesTo: z.array(z.enum(MEDIA_KINDS)) })),
});

export const genreListQuerySchema = z.object({ kind: z.enum(SLUGGED_KINDS).optional() });

/** The original languages works in the catalog have, the most common first. */
export const languageListSchema = z.object({
  items: z.array(z.object({ code: z.string(), count: z.number().int() })),
});
export type LanguageList = z.infer<typeof languageListSchema>;

export const externalLinkSchema = z.object({
  provider: z.string(),
  label: z.string(),
  url: z.string(),
});

export const mediaDetailSchema = mediaSummarySchema.extend({
  originalTitle: z.string().nullable(),
  overview: z.string().nullable(),
  tagline: z.string().nullable(),
  endDate: z.iso.date().nullable(),
  runtimeMinutes: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  status: z.enum(MEDIA_STATUSES).nullable(),
  originalLanguage: z.string().nullable(),
  /** The age certification, for films and series that have one. */
  contentRating: z.enum(CONTENT_RATINGS).nullable(),
  countries: z.array(z.string()),
  backdropUrl: z.string().nullable(),
  discNumber: z.number().int().nullable(),
  /** Small provider facts (network, album type…). */
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  genres: z.array(genreSchema),
  /** Kind of the children (seasons, episodes, tracks), if this kind has any. */
  childKind: z.enum(MEDIA_KINDS).nullable(),
  childCount: z.number().int(),
  /** Root first: series → season for an episode. */
  ancestors: z.array(mediaSummarySchema),
  previous: mediaSummarySchema.nullable(),
  next: mediaSummarySchema.nullable(),
  externalLinks: z.array(externalLinkSchema),
});

export const mediaPageSchema = pageSchema(mediaSummarySchema);

export const personSummarySchema = z.object({
  id: z.uuid(),
  kind: z.enum(PERSON_KINDS),
  slug: z.string(),
  name: z.string(),
  imageUrl: z.string().nullable(),
  /** `music` for artists and bands (shown under /artist), `screen` otherwise. */
  domain: z.enum(['music', 'screen']),
});

export const creditSchema = z.object({
  person: personSummarySchema,
  characterName: z.string().nullable(),
  isPrimary: z.boolean(),
});

export const creditGroupsSchema = z.object({
  groups: z.array(z.object({ role: z.enum(CREDIT_ROLES), credits: z.array(creditSchema) })),
});

export const relatedMediaSchema = z.object({
  items: z.array(
    z.object({
      /** Read as "<this media> <type> <media>" when outgoing, reversed when incoming. */
      type: z.enum(RELATION_TYPES),
      direction: z.enum(['outgoing', 'incoming']),
      media: mediaSummarySchema,
    }),
  ),
});

export const personPageSchema = pageSchema(personSummarySchema);

export const personDetailSchema = personSummarySchema.extend({
  sortName: z.string().nullable(),
  bio: z.string().nullable(),
  bornOn: z.iso.date().nullable(),
  diedOn: z.iso.date().nullable(),
  formedYear: z.number().int().nullable(),
  disbandedYear: z.number().int().nullable(),
  country: z.string().nullable(),
  roles: z.array(z.object({ role: z.enum(CREDIT_ROLES), count: z.number().int() })),
  externalLinks: z.array(externalLinkSchema),
});

export const personCreditPageSchema = pageSchema(
  z.object({
    media: mediaSummarySchema,
    role: z.enum(CREDIT_ROLES),
    characterName: z.string().nullable(),
  }),
);

// ── Requests ─────────────────────────────────────────────────────────────────

export const mediaIdParamsSchema = z.object({ id: z.uuid() });

export const mediaBySlugParamsSchema = z.object({
  kind: z.enum(SLUGGED_KINDS),
  slug: slugSchema,
});

/** `?season=1&episode=2` addresses a season/episode under a series. */
export const mediaBySlugQuerySchema = z
  .object({
    season: z.coerce.number().int().min(0).max(10_000).optional(),
    episode: z.coerce.number().int().min(0).max(100_000).optional(),
  })
  .refine((q) => q.episode === undefined || q.season !== undefined, {
    path: ['episode'],
    message: 'An episode needs a season',
  });

export const catalogQuerySchema = z.object({
  kind: z.enum(SLUGGED_KINDS).optional(),
  genre: slugSchema.optional(),
  /** Title search for pickers (the search page uses `/search`); ignores `sort` and `decade`. */
  q: z.string().trim().min(1).max(100).optional(),
  /** Browse order; `newest` when absent. */
  sort: z.enum(MEDIA_SORTS).optional(),
  decade: decadeSchema.optional(),
  ...workFilterShape,
});

export const personSlugParamsSchema = z.object({ slug: slugSchema });

export const personSearchQuerySchema = z.object({ q: z.string().trim().min(1).max(100) });

export const personCreditsQuerySchema = z.object({ role: z.enum(CREDIT_ROLES).optional() });

export const catalogImportBodySchema = z.object({
  provider: z.enum(CATALOG_PROVIDERS),
  kind: z.enum(IMPORTABLE_KINDS),
  /** The provider's own id (TMDB numeric id, AniList id, MusicBrainz release-group MBID…). */
  externalId: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid id'),
});

export const catalogImportResponseSchema = z.object({ queued: z.literal(true) });

// ── Types ────────────────────────────────────────────────────────────────────

export type MediaAddress = z.infer<typeof mediaAddressSchema>;
export type Genre = z.infer<typeof genreSchema>;
export type GenreList = z.infer<typeof genreListSchema>;
export type MediaSummary = z.infer<typeof mediaSummarySchema>;
export type MediaDetail = z.infer<typeof mediaDetailSchema>;
export type ExternalLink = z.infer<typeof externalLinkSchema>;
export type PersonSummary = z.infer<typeof personSummarySchema>;
export type PersonDetail = z.infer<typeof personDetailSchema>;
export type Credit = z.infer<typeof creditSchema>;
export type CreditGroups = z.infer<typeof creditGroupsSchema>;
export type RelatedMedia = z.infer<typeof relatedMediaSchema>;
export type PersonCreditPage = z.infer<typeof personCreditPageSchema>;
export type CatalogImportBody = z.infer<typeof catalogImportBodySchema>;
