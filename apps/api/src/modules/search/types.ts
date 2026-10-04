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
    query: { q: string; types?: SearchType[]; kind?: SluggedKind; limit: number },
  ): Promise<SearchResult>;
  works(
    viewer: Viewer | null,
    q: string,
    page: SearchPage,
    kind?: SluggedKind,
  ): Promise<Page<MediaSummary>>;
  people(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<PersonSummary>>;
  members(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<MemberHit>>;
  lists(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<List>>;
  reviews(viewer: Viewer | null, q: string, page: SearchPage): Promise<Page<ReviewHit>>;
}
