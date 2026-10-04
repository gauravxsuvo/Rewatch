'use client';

import type { Notification, Page } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import type { NotificationViewer } from '@/lib/notifications';
import { announceUnread, notificationsApi } from './api';
import { NotificationItem } from './notification-item';

/**
 * The viewer's notifications, newest first. The next page loads as the end comes
 * into view (and on the button); opening one marks it read; "Mark all as read"
 * marks everything up to the newest one shown, so what arrived meanwhile stays unread.
 */
export function NotificationList({
  initial,
  unreadOnly,
  viewer,
  empty,
  compact = false,
}: {
  initial: Page<Notification>;
  unreadOnly: boolean;
  viewer: NotificationViewer;
  /** Shown when there is nothing. */
  empty: ReactNode;
  /** The narrow, card-less version for the slide-over panel (no Refresh button). */
  compact?: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [marking, setMarking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // A different first page (other filter, a refresh) replaces what is shown.
  const [source, setSource] = useState(initial);
  if (source !== initial) {
    setSource(initial);
    setItems(initial.items);
    setCursor(initial.nextCursor);
    setError(null);
  }

  async function more() {
    if (!cursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const page = await notificationsApi.list({ unread: unreadOnly, cursor });
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  const loadMore = useRef(more);
  useEffect(() => {
    loadMore.current = more;
  });

  // Load the next page when the end of the list comes near; stop after a failure (the button retries).
  const watching = cursor !== null && !loading && error === null;
  useEffect(() => {
    const target = end.current;
    if (!watching || !target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore.current();
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [watching, items.length]);

  function open(item: Notification) {
    if (item.read) return;
    setItems((current) => current.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
    notificationsApi
      .markRead({ ids: [item.id] })
      .then(announceUnread)
      .catch(() => {
        // It stays read here; the next load shows the truth.
      });
  }

  async function markAll() {
    const newest = items[0];
    if (!newest || marking) return;
    setMarking(true);
    setError(null);
    try {
      announceUnread(await notificationsApi.markRead({ all: true, upTo: newest.at }));
      if (unreadOnly) {
        setItems([]);
        setCursor(null);
      } else {
        setItems((current) => current.map((n) => ({ ...n, read: true })));
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setMarking(false);
    }
  }

  const refresh = compact ? null : (
    <Button variant="ghost" size="sm" onClick={() => router.refresh()}>
      Refresh
    </Button>
  );

  if (items.length === 0 && cursor === null) {
    return (
      <>
        {refresh ? <div className="mb-6 flex justify-end">{refresh}</div> : null}
        {empty}
      </>
    );
  }

  const anyUnread = items.some((item) => !item.read);
  return (
    <div>
      <div className={cn('flex items-center justify-end gap-2', compact ? 'mb-2 px-2' : 'mb-6')}>
        {refresh}
        <Button
          variant={compact ? 'ghost' : 'secondary'}
          size="sm"
          onClick={() => void markAll()}
          disabled={!anyUnread || marking}
        >
          {marking ? 'Marking…' : 'Mark all as read'}
        </Button>
      </div>
      <ol className={cn('flex flex-col', compact ? 'gap-0.5' : 'gap-3')}>
        {items.map((item) => (
          <li key={item.id}>
            <NotificationItem item={item} viewer={viewer} onOpen={open} compact={compact} />
          </li>
        ))}
      </ol>
      {error ? (
        <Notice tone="danger" className="mt-6">
          {error}
        </Notice>
      ) : null}
      {cursor ? (
        <div ref={end} className={compact ? 'mt-4 px-2' : 'mt-8'}>
          <Button variant="secondary" onClick={() => void more()} disabled={loading}>
            {loading ? 'Loading…' : error ? 'Try again' : 'Show more'}
          </Button>
        </div>
      ) : (
        <p className={cn('text-center text-sm text-subtle', compact ? 'mt-6' : 'mt-8')}>
          That’s everything.
        </p>
      )}
    </div>
  );
}
