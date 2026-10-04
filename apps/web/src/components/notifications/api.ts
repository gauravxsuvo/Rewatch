import type {
  NotificationPage,
  NotificationPreference,
  NotificationPreferences,
  NotificationsReadBody,
  UnreadCount,
} from '@rewatch/contracts';
import { apiClient } from '@/lib/api/client';

/** Calls to the notifications API from the browser. */
export const notificationsApi = {
  list: (options: { unread?: boolean; cursor?: string | null } = {}) => {
    const query = new URLSearchParams({ limit: '20' });
    if (options.unread) query.set('unread', 'true');
    if (options.cursor) query.set('cursor', options.cursor);
    return apiClient<NotificationPage>(`/notifications?${query}`);
  },
  unreadCount: () => apiClient<UnreadCount>('/notifications/unread-count'),
  /** Survives the page being left right after (a click that opens something else). */
  markRead: (body: NotificationsReadBody) =>
    apiClient<UnreadCount>('/notifications/read', { method: 'POST', body, keepalive: true }),
  savePreferences: (items: NotificationPreference[]) =>
    apiClient<NotificationPreferences>('/me/notification-preferences', {
      method: 'PATCH',
      body: { items },
    }),
};

const UNREAD_EVENT = 'rewatch:unread-count';

/** Tells the bell the new badge, so it does not wait for its next poll. */
export function announceUnread(count: UnreadCount) {
  window.dispatchEvent(new CustomEvent<UnreadCount>(UNREAD_EVENT, { detail: count }));
}

/** Runs `listener` whenever something announces a new badge; returns the way to stop. */
export function onUnread(listener: (count: UnreadCount) => void): () => void {
  const handle = (event: Event) => listener((event as CustomEvent<UnreadCount>).detail);
  window.addEventListener(UNREAD_EVENT, handle);
  return () => window.removeEventListener(UNREAD_EVENT, handle);
}
