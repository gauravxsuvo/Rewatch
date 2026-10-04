import type {
  CatalogProvider,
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
