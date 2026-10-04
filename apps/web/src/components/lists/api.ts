import type {
  LikeResult,
  List,
  ListCreateBody,
  ListItem,
  ListItemAddBody,
  ListItemResult,
  ListItemUpdateBody,
  ListSort,
  ListUpdateBody,
  MediaSummary,
  MyListEntry,
  Page,
  PersonSummary,
  SaveResult,
  Settings,
} from '@rewatch/contracts';
import { apiClient } from '@/lib/api/client';

/** Calls to the lists API from the browser. */
export const listsApi = {
  create: (body: ListCreateBody) => apiClient<List>('/lists', { method: 'POST', body }),
  update: (id: string, body: ListUpdateBody) =>
    apiClient<List>(`/lists/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => apiClient<null>(`/lists/${id}`, { method: 'DELETE' }),

  items: (id: string, cursor?: string | null) => {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    return apiClient<Page<ListItem>>(`/lists/${id}/items?${query}`);
  },
  addItem: (id: string, body: ListItemAddBody) =>
    apiClient<ListItemResult>(`/lists/${id}/items`, { method: 'POST', body }),
  updateItem: (id: string, itemId: string, body: ListItemUpdateBody) =>
    apiClient<ListItemResult>(`/lists/${id}/items/${itemId}`, { method: 'PATCH', body }),
  removeItem: (id: string, itemId: string) =>
    apiClient<null>(`/lists/${id}/items/${itemId}`, { method: 'DELETE' }),

  like: (id: string) => apiClient<LikeResult>(`/lists/${id}/like`, { method: 'POST' }),
  unlike: (id: string) => apiClient<LikeResult>(`/lists/${id}/like`, { method: 'DELETE' }),
  save: (id: string) => apiClient<SaveResult>(`/lists/${id}/save`, { method: 'POST' }),
  unsave: (id: string) => apiClient<SaveResult>(`/lists/${id}/save`, { method: 'DELETE' }),

  /** Your lists, with the item that holds `mediaId` (for "add to list"). */
  mine: (mediaId?: string, cursor?: string | null) => {
    const query = new URLSearchParams({ limit: '100' });
    if (mediaId) query.set('mediaId', mediaId);
    if (cursor) query.set('cursor', cursor);
    return apiClient<Page<MyListEntry>>(`/me/lists?${query}`);
  },
  forMedia: (mediaId: string, sort: ListSort, cursor?: string | null) => {
    const query = new URLSearchParams({ sort, limit: '12' });
    if (cursor) query.set('cursor', cursor);
    return apiClient<Page<List>>(`/media/${mediaId}/lists?${query}`);
  },
  saved: (cursor?: string | null) => {
    const query = new URLSearchParams({ limit: '24' });
    if (cursor) query.set('cursor', cursor);
    return apiClient<Page<List>>(`/me/saved-lists?${query}`);
  },
  forUser: (username: string, sort: ListSort, cursor?: string | null) => {
    const query = new URLSearchParams({ sort, limit: '24' });
    if (cursor) query.set('cursor', cursor);
    return apiClient<Page<List>>(`/users/${username}/lists?${query}`);
  },

  searchMedia: (q: string, signal?: AbortSignal) =>
    apiClient<Page<MediaSummary>>(`/media?${new URLSearchParams({ q, limit: '8' })}`, { signal }),
  searchPeople: (q: string, signal?: AbortSignal) =>
    apiClient<Page<PersonSummary>>(`/people?${new URLSearchParams({ q, limit: '5' })}`, {
      signal,
    }),
  settings: () => apiClient<Settings>('/me/settings'),
};
