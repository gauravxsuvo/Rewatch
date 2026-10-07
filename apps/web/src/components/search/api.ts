import type {
  CatalogLookup,
  CatalogRequest,
  ImportableKind,
  LookupScope,
  SearchResult,
  SearchType,
} from '@rewatch/contracts';
import { apiClient } from '@/lib/api/client';

export const searchApi = {
  /** The best few of each group, for the palette and the search page. */
  all: (
    q: string,
    options: { types?: SearchType[]; limit?: number },
    signal?: AbortSignal,
  ): Promise<SearchResult> => {
    const query = new URLSearchParams({ q, limit: String(options.limit ?? 5) });
    if (options.types) query.set('types', options.types.join(','));
    return apiClient<SearchResult>(`/search?${query}`, { signal });
  },

  /** What the wider catalog has under a name: one scope (a kind, songs, artists), or `all` of them in one request. */
  lookup: (q: string, kind: LookupScope | 'all', signal?: AbortSignal): Promise<CatalogLookup> =>
    apiClient<CatalogLookup>(`/catalog/lookup?${new URLSearchParams({ q, kind })}`, { signal }),

  /** Asks for a work from another source to be added. */
  request: (body: {
    provider: string;
    kind: ImportableKind;
    externalId: string;
  }): Promise<CatalogRequest> =>
    apiClient<CatalogRequest>('/catalog/requests', { method: 'POST', body }),

  requestStatus: (id: string): Promise<CatalogRequest> =>
    apiClient<CatalogRequest>(`/catalog/requests/${id}`),
};
