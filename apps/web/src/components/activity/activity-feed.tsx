'use client';

import type { Activity, Page } from '@rewatch/contracts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import type { ActivityFilters } from '@/lib/activity';
import { activityApi } from './api';
import { ActivityCard } from './activity-card';

/** Where a feed's activity comes from, so it can fetch the next page itself. */
export type ActivitySource = { of: 'feed' } | { of: 'user'; username: string };

function loadFrom(source: ActivitySource, filters: ActivityFilters, cursor: string) {
  return source.of === 'feed'
    ? activityApi.feed(filters, cursor)
    : activityApi.forUser(source.username, filters, cursor);
}

/**
 * Activity cards, newest first. The next page loads as the end comes into view
 * (and on the button, for anyone who cannot scroll their way to it).
 */
export function ActivityFeed({
  initial,
  source: origin,
  filters,
  viewerId,
  empty,
}: {
  initial: Page<Activity>;
  source: ActivitySource;
  filters: ActivityFilters;
  viewerId: string | null;
  /** Shown when there is nothing. */
  empty: ReactNode;
}) {
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // A different first page (other filters, a refresh) replaces what is shown.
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
      const page = await loadFrom(origin, filters, cursor);
      setItems((current) => {
        const seen = new Set(current.map((activity) => activity.id));
        return [...current, ...page.items.filter((activity) => !seen.has(activity.id))];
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

  if (items.length === 0 && cursor === null) return <>{empty}</>;

  return (
    <div>
      <ol className="flex flex-col gap-9">
        {items.map((activity) => (
          <li key={activity.id}>
            <ActivityCard activity={activity} viewerId={viewerId} />
          </li>
        ))}
      </ol>
      {error ? (
        <Notice tone="danger" className="mt-6">
          {error}
        </Notice>
      ) : null}
      {cursor ? (
        <div ref={end} className="mt-10">
          <Button variant="secondary" onClick={() => void more()} disabled={loading}>
            {loading ? 'Loading…' : error ? 'Try again' : 'Show more'}
          </Button>
        </div>
      ) : (
        <p className="mt-10 text-center text-sm text-subtle">You have reached the end.</p>
      )}
    </div>
  );
}
