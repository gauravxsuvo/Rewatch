import type { Activity, LikeResult, Page } from '@rewatch/contracts';
import { apiClient } from '@/lib/api/client';
import { activityQuery, type ActivityFilters } from '@/lib/activity';

/** Calls to the activity API from the browser. */
export const activityApi = {
  feed: (filters: ActivityFilters, cursor?: string | null) =>
    apiClient<Page<Activity>>(`/feed?${activityQuery(filters, { cursor })}`),
  forUser: (username: string, filters: ActivityFilters, cursor?: string | null) =>
    apiClient<Page<Activity>>(`/users/${username}/activity?${activityQuery(filters, { cursor })}`),
  like: (id: string) => apiClient<LikeResult>(`/activities/${id}/like`, { method: 'POST' }),
  unlike: (id: string) => apiClient<LikeResult>(`/activities/${id}/like`, { method: 'DELETE' }),
};
