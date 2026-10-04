'use client';

import { BellIcon } from '@/components/ui/icons';
import { bellLabel } from '@/lib/notifications';
import { UnreadBadge, useNotificationsPanel } from './notifications-panel';

/**
 * The bell in the header on a phone, where the side navigation is a bar along the bottom with
 * no room for it. It opens the notification panel and shows what is waiting; from `md` the
 * panel is opened from the side navigation instead.
 */
export function NotificationBell() {
  const { enabled, open, unread, toggle } = useNotificationsPanel();
  if (!enabled) return null;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={bellLabel(unread)}
      aria-haspopup="dialog"
      aria-expanded={open}
      className="relative inline-flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg md:hidden"
    >
      <BellIcon className="size-5" />
      <UnreadBadge unread={unread} className="absolute -right-0.5 -top-0.5" />
    </button>
  );
}
