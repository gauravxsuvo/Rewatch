'use client';

import type { UnreadCount } from '@rewatch/contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BellIcon } from '@/components/ui/icons';
import { badgeLabel, bellLabel } from '@/lib/notifications';
import { notificationsApi, onUnread } from './api';

/** How often an open tab asks how many notifications are waiting. */
const POLL_MS = 60_000;

/**
 * The bell in the header. It asks for the unread count when it appears, once a
 * minute while the tab is visible, when the tab comes back, and whenever the
 * notification centre changes the count; it stays quiet if the request fails.
 */
export function NotificationBell() {
  const [unread, setUnread] = useState<UnreadCount | null>(null);

  useEffect(() => {
    let active = true;
    async function refresh() {
      if (document.visibilityState === 'hidden') return;
      try {
        const next = await notificationsApi.unreadCount();
        if (active) setUnread(next);
      } catch {
        // A missed poll is not worth a message; the next one tries again.
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => void refresh();
    document.addEventListener('visibilitychange', onVisible);
    const stopListening = onUnread((next) => setUnread(next));
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      stopListening();
    };
  }, []);

  const waiting = unread !== null && unread.count > 0;
  return (
    <Link
      href="/notifications"
      aria-label={bellLabel(unread)}
      className="relative inline-flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
    >
      <BellIcon className="size-5" />
      {waiting ? (
        <span
          aria-hidden
          className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-accent-fg ring-2 ring-bg"
        >
          {badgeLabel(unread)}
        </span>
      ) : null}
    </Link>
  );
}
