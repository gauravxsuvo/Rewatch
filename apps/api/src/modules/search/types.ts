import type {
  List,
  MediaSummary,
  MemberHit,
  Page,
  PersonSummary,
  ReviewHit,
  SearchResult,
  SearchType,
  SluggedKind,
} from '@rewatch/contracts';
import type { Viewer } from '../auth/types';
import type { FactsFilter } from '../media/repository';

/** One page of a single kind of result: a window into the best matches. */
export interface SearchPage {
  limit: number;
  cursor?: string;
}

/**
 * Search behind an interface (ADR-013): Postgres today (full text for words,
 * trigrams for typos), a dedicated engine if measurements ever ask for one.
 * Every method takes the viewer, because what may be found depends on who asks.
 */
export interface SearchService {
  /** The best few of each requested group (all groups when `types` is absent). */
  all(
    viewer: Viewer | null,
    query: { q: string; types?: SearchType[]; kind?: SluggedKind; limit: number } & FactsFilter,
  ): Promise<SearchResult>;
  /** Films, series and albums (one kind when named; `track` too, though songs have their own). */
  works(
    viewer: Viewer | null,
    q: string,
    page: SearchPage,
    kind?: SluggedKind,
    facts?: FactsFilter,
  ): Promise<Page<MediaSummary>>;
  /** Tracks, found by title or by the artist credited on them. */
  songs(
    viewer: Viewer | null,
    q: string,
    page: SearchPage,
    facts?: FactsFilter,
  ): Promise<Page<MediaSummary>>;
  /** Singers, songwriters, performers and bands: the people credited on music. */
  artists(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<PersonSummary>>;
  /** Cast and crew: the people of everything but music. */
  people(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<PersonSummary>>;
  members(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<MemberHit>>;
  lists(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<List>>;
  reviews(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<ReviewHit>>;
}
