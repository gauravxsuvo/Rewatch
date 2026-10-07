import { z } from 'zod';
import { listSchema } from './lists';
import {
  CATALOG_PROVIDERS,
  IMPORTABLE_KINDS,
  SLUGGED_KINDS,
  catalogImportBodySchema,
  mediaAddressSchema,
  mediaSummarySchema,
  personSummarySchema,
  workFilterShape,
} from './media';
import { pageSchema } from './pagination';
import { userSummarySchema } from './social';

// ── Enums & limits ───────────────────────────────────────────────────────────

/**
 * What can be searched, in the order the search page shows it (ADR-044, ADR-077).
 *
 * The groups do not overlap: `works` are films, series and albums, `songs` are the tracks of
 * albums, `artists` are the people and bands credited on music (singers, songwriters,
 * performers) and `people` are everyone else in the catalog (cast and crew). A person with
 * both kinds of credit is found in both.
 */
export const SEARCH_TYPES = [
  'works',
  'songs',
  'artists',
  'people',
  'members',
  'lists',
  'reviews',
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** One letter is enough to search: people type what they have, and "a" or "9" can be a title. */
export const SEARCH_QUERY_MIN = 1;
/** The outside sources are asked only about a word of this many characters (each ask is a request to a provider). */
export const LOOKUP_QUERY_MIN = 2;
export const SEARCH_QUERY_MAX = 100;
/** Most results per group on the grouped search. */
export const SEARCH_GROUP_MAX = 20;
/**
 * How far into the relevance order a search can be paged. Relevance has no stable
 * keyset, so pages are windows into the best results; nobody reads past a hundred.
 */
export const SEARCH_WINDOW = 100;
export const SEARCH_PAGE_MAX = 50;

/** A person asking to add things found at other sources may open this many a request an hour. */
export const CATALOG_REQUESTS_PER_HOUR = 20;
/** Open requests in all; beyond it the answer is "busy, try later" (a ceiling on provider load). */
export const CATALOG_REQUESTS_OPEN_MAX = 500;

export const CatalogRequestErrorCode = {
  /** The person has used their hourly allowance. */
  TooManyRequests: 'catalog_request_limit',
  /** Too many imports are waiting for everyone; try again later. */
  Busy: 'catalog_busy',
  /** The provider (or the kind) is not enabled here. */
  ProviderDisabled: 'provider_disabled',
} as const;

// ── Requests ─────────────────────────────────────────────────────────────────

/** Free text for a search: at least one character (spaces do not count), at most one hundred. */
export const searchTextSchema = z.string().trim().min(SEARCH_QUERY_MIN).max(SEARCH_QUERY_MAX);

/** Free text for the outside sources: at least two characters, at most one hundred. */
export const lookupTextSchema = z.string().trim().min(LOOKUP_QUERY_MIN).max(SEARCH_QUERY_MAX);

const typeList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.enum(SEARCH_TYPES)).min(1).max(SEARCH_TYPES.length));

export const searchQuerySchema = z.object({
  q: searchTextSchema,
  /** Which groups to return (comma separated); all when absent. */
  types: typeList.optional(),
  /** Narrows works to one kind (films, series and albums unless a kind is named). */
  kind: z.enum(SLUGGED_KINDS).optional(),
  /** Narrow works and songs by language, age rating and lyrics. */
  ...workFilterShape,
  /** Results per group. */
  limit: z.coerce.number().int().min(1).max(SEARCH_GROUP_MAX).default(5),
});

export const searchTypeParamsSchema = z.object({ type: z.enum(SEARCH_TYPES) });

export const searchPageQuerySchema = z.object({
  q: searchTextSchema,
  kind: z.enum(SLUGGED_KINDS).optional(),
  ...workFilterShape,
  limit: z.coerce.number().int().min(1).max(SEARCH_PAGE_MAX).default(20),
  cursor: z.string().min(1).max(64).optional(),
});

// ── Results ──────────────────────────────────────────────────────────────────

export const memberHitSchema = userSummarySchema.extend({
  /** Follows need approval: the profile shows its owner and nothing else until approved. */
  isPrivate: z.boolean(),
  followers: z.number().int(),
});

export const reviewHitSchema = z.object({
  id: z.uuid(),
  author: userSummarySchema,
  media: mediaSummarySchema,
  /** Null when unrated or when the author keeps ratings private from this viewer. */
  rating: z.number().int().nullable(),
  /** The best matching stretch of the text (plain text; reviews with spoilers are never searched). */
  snippet: z.string(),
  likeCount: z.number().int(),
  publishedAt: z.iso.datetime(),
});

export const searchResultSchema = z.object({
  query: z.string(),
  /** Films, series and albums. */
  works: z.array(mediaSummarySchema),
  /** Tracks, also found by the name of the artist credited on them. */
  songs: z.array(mediaSummarySchema),
  /** Singers, songwriters, performers and bands. */
  artists: z.array(personSummarySchema),
  /** Cast and crew of films and series. */
  people: z.array(personSummarySchema),
  members: z.array(memberHitSchema),
  lists: z.array(listSchema),
  reviews: z.array(reviewHitSchema),
  /** Groups with more results than were returned: the page offers "see all". */
  more: z.object({
    works: z.boolean(),
    songs: z.boolean(),
    artists: z.boolean(),
    people: z.boolean(),
    members: z.boolean(),
    lists: z.boolean(),
    reviews: z.boolean(),
  }),
});

export const mediaSearchPageSchema = pageSchema(mediaSummarySchema);
export const personSearchPageSchema = pageSchema(personSummarySchema);
export const memberSearchPageSchema = pageSchema(memberHitSchema);
export const listSearchPageSchema = pageSchema(listSchema);
export const reviewSearchPageSchema = pageSchema(reviewHitSchema);

// ── Other sources (import on miss, ADR-045) ──────────────────────────────────

/**
 * What a lookup in the other sources can ask for: a kind of work, or songs, or artists. A song and
 * an artist are not added by themselves: Rewatch holds a song with its album, and an artist is the
 * credit on albums, so both are found as the album that gets added (ADR-083).
 */
export const LOOKUP_SCOPES = [...IMPORTABLE_KINDS, 'song', 'artist'] as const;
export type LookupScope = (typeof LOOKUP_SCOPES)[number];

/** What a candidate was found by: the title of a work, the title of a song, or an artist's name. */
export const CANDIDATE_MATCHES = ['title', 'song', 'artist'] as const;
export type CandidateMatch = (typeof CANDIDATE_MATCHES)[number];

export const catalogLookupQuerySchema = z.object({
  q: lookupTextSchema,
  /** `all` asks for every scope at once, in one request. */
  kind: z.enum([...LOOKUP_SCOPES, 'all']),
});

export const providerCandidateSchema = z.object({
  provider: z.enum(CATALOG_PROVIDERS),
  /** What adding it brings in: a song comes as its album, and so does an artist's record. */
  kind: z.enum(IMPORTABLE_KINDS),
  /** How it was found. For a `song` the title is the song's, for an `artist` the byline is theirs. */
  match: z.enum(CANDIDATE_MATCHES),
  /** The provider's own id; send it back to add the work. */
  externalId: z.string(),
  title: z.string(),
  year: z.number().int().nullable(),
  posterUrl: z.string().nullable(),
  /** Director, creator or artist, when the provider's search says. */
  byline: z.string().nullable(),
  overview: z.string().nullable(),
  /** Already in the catalog: where to open it. */
  inCatalog: mediaAddressSchema.nullable(),
});

export const catalogLookupSchema = z.object({
  items: z.array(providerCandidateSchema),
  /** Providers that did not answer; the rest did. */
  unavailable: z.array(z.enum(CATALOG_PROVIDERS)),
});

export const catalogRequestBodySchema = catalogImportBodySchema;

export const catalogRequestParamsSchema = z.object({ id: z.uuid() });

export const catalogRequestSchema = z.object({
  /** Null when the work was already in the catalog: nothing was queued, so there is nothing to follow. */
  id: z.uuid().nullable(),
  /** `ready` once the work exists (see `address`); `failed` when the provider has no such thing. */
  status: z.enum(['queued', 'ready', 'failed']),
  address: mediaAddressSchema.nullable(),
  reason: z.string().nullable(),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type SearchQuery = z.infer<typeof searchQuerySchema>;
export type MemberHit = z.infer<typeof memberHitSchema>;
export type ReviewHit = z.infer<typeof reviewHitSchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;
export type ProviderCandidate = z.infer<typeof providerCandidateSchema>;
export type CatalogLookup = z.infer<typeof catalogLookupSchema>;
export type CatalogRequest = z.infer<typeof catalogRequestSchema>;
