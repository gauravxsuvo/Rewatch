import type { ImportItem, ImportProgress, ImportState } from '@rewatch/contracts';
import { apiClient } from '@/lib/api/client';

/** Calls to the import API from the browser. */
export const importApi = {
  latest: () => apiClient<ImportState>('/me/imports/latest'),
  start: (items: ImportItem[]) =>
    apiClient<ImportProgress>('/me/imports', {
      method: 'POST',
      body: { source: 'letterboxd', items },
    }),
  cancel: (id: string) => apiClient<ImportState>(`/me/imports/${id}/cancel`, { method: 'POST' }),
};
