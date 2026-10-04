import type {
  Discussion,
  DiscussionCreateInput,
  DiscussionHubKind,
  DiscussionSort,
  DiscussionSummary,
  DiscussionUpdateInput,
  Page,
  VoteResult,
} from '@rewatch/contracts';
import { apiClient } from '@/lib/api/client';

/** Where a list of discussions comes from. */
export type DiscussionSource =
  | { type: 'media'; mediaId: string }
  | { type: 'person'; slug: string }
  | { type: 'hub'; kind: DiscussionHubKind | null };

function pageUrl(
  source: DiscussionSource,
  sort: DiscussionSort,
  cursor: string | null,
  kind?: DiscussionHubKind | null,
): string {
  const query = new URLSearchParams({ sort, limit: '15' });
  if (cursor) query.set('cursor', cursor);
  switch (source.type) {
    case 'media':
      return `/media/${source.mediaId}/discussions?${query}`;
    case 'person':
      return `/people/${encodeURIComponent(source.slug)}/discussions?${query}`;
    case 'hub': {
      const narrowed = kind === undefined ? source.kind : kind;
      if (narrowed) query.set('kind', narrowed);
      return `/discussions?${query}`;
    }
  }
}

/** Calls to the discussions API from the browser. */
export const discussionsApi = {
  page: (
    source: DiscussionSource,
    sort: DiscussionSort,
    cursor: string | null = null,
    kind?: DiscussionHubKind | null,
  ) => apiClient<Page<DiscussionSummary>>(pageUrl(source, sort, cursor, kind)),
  create: (body: DiscussionCreateInput) =>
    apiClient<Discussion>('/discussions', { method: 'POST', body }),
  update: (id: string, body: DiscussionUpdateInput) =>
    apiClient<Discussion>(`/discussions/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => apiClient<null>(`/discussions/${id}`, { method: 'DELETE' }),
  /** The text of a discussion even behind its spoiler shield. */
  reveal: (id: string) => apiClient<Discussion>(`/discussions/${id}?reveal=true`),
  vote: (id: string) => apiClient<VoteResult>(`/discussions/${id}/vote`, { method: 'PUT' }),
  unvote: (id: string) => apiClient<VoteResult>(`/discussions/${id}/vote`, { method: 'DELETE' }),
  lock: (id: string) => apiClient<Discussion>(`/discussions/${id}/lock`, { method: 'PUT' }),
  unlock: (id: string) => apiClient<Discussion>(`/discussions/${id}/lock`, { method: 'DELETE' }),
  pin: (id: string) => apiClient<Discussion>(`/discussions/${id}/pin`, { method: 'PUT' }),
  unpin: (id: string) => apiClient<Discussion>(`/discussions/${id}/pin`, { method: 'DELETE' }),
};
