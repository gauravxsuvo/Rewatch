import type {
  CatalogProvider,
  ContentRating,
  CreditRole,
  ImportableKind,
  MediaKind,
  MediaStatus,
  PersonKind,
  RelationType,
} from '@rewatch/contracts';

/**
 * Identity of an entity at a provider. The namespace encodes the entity type
 * where a provider reuses ids across types (`tmdb:movie`, `tmdb:tv`).
 */
export interface ExternalRef {
  namespace: string;
  id: string;
}

export interface NormalizedPerson {
  kind: PersonKind;
  name: string;
  sortName?: string | null;
  bio?: string | null;
  imageUrl?: string | null;
  /** YYYY-MM-DD */
  bornOn?: string | null;
  diedOn?: string | null;
  formedYear?: number | null;
  disbandedYear?: number | null;
  country?: string | null;
  /** At least one; the first is this provider's own id. */
  externalIds: ExternalRef[];
}

export interface NormalizedCredit {
  person: NormalizedPerson;
  role: CreditRole;
  characterName?: string | null;
  position?: number;
  isPrimary?: boolean;
}

export interface NormalizedRelation {
  /** Read as "<this media> <type> <target>": `sequel_of`, `soundtrack_of`… */
  type: RelationType;
  target: ExternalRef;
}

/**
 * Provider-agnostic description of a work and everything under it. Providers
 * produce these; the importer is the only code that turns them into rows.
 */
export interface NormalizedMedia {
  kind: MediaKind;
  /** At least one; the first is this provider's own id. */
  externalIds: ExternalRef[];
  title: string;
  /** A stand-in ("Episode 3"): used for new rows, never overwrites a real title. */
  placeholderTitle?: boolean;
  originalTitle?: string | null;
  sortTitle?: string | null;
  overview?: string | null;
  tagline?: string | null;
  /** YYYY-MM-DD */
  releaseDate?: string | null;
  releaseYear?: number | null;
  endDate?: string | null;
  runtimeMinutes?: number | null;
  durationMs?: number | null;
  status?: MediaStatus | null;
  /** ISO 639-1 */
  originalLanguage?: string | null;
  /** ISO 3166-1 alpha-2 */
  countries?: string[];
  posterUrl?: string | null;
  backdropUrl?: string | null;
  attributes?: Record<string, string | number | boolean>;
  isAdult?: boolean;
  /** The age certification on the film or television scale (`normalize.contentRating`). */
  contentRating?: ContentRating | null;
  /** Lyrics of an album or track: true explicit, false clean; absent when the sources do not say. */
  explicit?: boolean | null;
  /** Children only: season / episode / track number. */
  position?: number;
  discNumber?: number | null;
  /** Rewatch genre slugs (provider vocabularies are mapped by `genre-map.ts`). */
  genres: string[];
  credits: NormalizedCredit[];
  children: NormalizedMedia[];
  relations: NormalizedRelation[];
}

/**
 * A search hit at a provider: enough to recognise a work and to ask for it
 * (ADR-045). Adult works are never returned.
 */
export interface ProviderHit {
  kind: ImportableKind;
  externalId: string;
  title: string;
  year: number | null;
  posterUrl: string | null;
  /** Director, creator or artist when the provider search result names one. */
  byline: string | null;
  /** A short description (at most 200 characters). */
  overview: string | null;
}

/** A streaming, rental or purchase service, as a source names it. */
export interface WatchProvider {
  id: string;
  name: string;
  /** The source's path to the service's logo (not a full address). */
  logoPath: string | null;
}

/** What a country offers for one title. Empty lists are left out of the source's answer. */
export interface CountryOffers {
  /** A page listing every offer in the country. */
  link: string | null;
  stream: WatchProvider[];
  free: WatchProvider[];
  rent: WatchProvider[];
  buy: WatchProvider[];
}

/** Offers by ISO 3166-1 alpha-2 country. */
export type WatchProviders = Record<string, CountryOffers>;

/** Where an anime streams, as AniList lists it (no countries). */
export interface StreamingLink {
  site: string;
  url: string;
  icon: string | null;
}

/** A metadata source (ADR-014). Implementations must not write to the database. */
export interface MediaProvider {
  readonly id: CatalogProvider;
  readonly kinds: readonly ImportableKind[];
  /** Fetches a top-level work with its children, credits and genres. */
  fetchMedia(kind: ImportableKind, externalId: string): Promise<NormalizedMedia>;
  /**
   * What the provider has under a name: the best few of one kind. A `year` asks for works
   * released then, where the provider can filter by it (the others ignore it).
   */
  search(
    kind: ImportableKind,
    query: string,
    limit: number,
    options?: { year?: number },
  ): Promise<ProviderHit[]>;
  /**
   * Songs found by title, as the albums they are on (only the sources that know music): each hit
   * is titled with the song, and its `externalId` is the album that adding it brings in.
   */
  searchSongs?(query: string, limit: number): Promise<ProviderHit[]>;
  /**
   * The albums of the artists a name matches (only the sources that know music): each hit is an
   * album, with the artist in its byline.
   */
  searchArtists?(query: string, limit: number): Promise<ProviderHit[]>;
  /** Where a film or series can be watched, by country (only the sources that know). */
  fetchWatchProviders?(kind: ImportableKind, externalId: string): Promise<WatchProviders>;
  /** Where an anime streams (only the sources that know). */
  fetchStreamingLinks?(kind: ImportableKind, externalId: string): Promise<StreamingLink[]>;
}

export type ProviderErrorReason =
  /** The provider has no such entity: retrying will not help. */
  | 'not_found'
  /** Timeouts, 5xx, rate limiting, open circuit: worth retrying later. */
  | 'unavailable'
  /** The provider answered with something we cannot use. */
  | 'invalid_response'
  /** The request is not supported by this provider (kind, disabled provider). */
  | 'unsupported';

export class ProviderError extends Error {
  /** Server-requested delay before retrying (from `Retry-After`). */
  public readonly retryAfterMs?: number;

  constructor(
    public readonly provider: string,
    public readonly reason: ProviderErrorReason,
    message: string,
    options?: { cause?: unknown; retryAfterMs?: number },
  ) {
    super(`${provider}: ${message}`, options);
    this.name = 'ProviderError';
    this.retryAfterMs = options?.retryAfterMs;
  }

  /** Whether a later attempt might succeed. */
  get retryable(): boolean {
    return this.reason === 'unavailable';
  }
}
