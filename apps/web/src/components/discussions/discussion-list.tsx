'use client';

import {
  DISCUSSION_SORTS,
  type DiscussionSort,
  type DiscussionSummary,
  type Page,
} from '@rewatch/contracts';
import { useRef, useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import { SORT_HINT, SORT_LABEL } from '@/lib/discussions';
import { discussionsApi, type DiscussionSource } from './api';
import { DiscussionRow } from './discussion-row';
import { NextArrow } from '@/components/ui/icons';

interface Loaded {
  items: DiscussionSummary[];
  nextCursor: string | null;
}

/**
 * Discussions in an order: the first page comes from the server, other orders and further pages
 * load on demand. With `showTabs` the reader picks the order; without, the page has chosen it
 * (the community page keeps it in the address).
 */
export function DiscussionList({
  source,
  initial,
  initialSort = 'active',
  showTabs,
  showAbout,
  empty,
}: {
  source: DiscussionSource;
  initial: Page<DiscussionSummary>;
  initialSort?: DiscussionSort;
  showTabs: boolean;
  /** Name the work or person on each row (the community page). */
  showAbout: boolean;
  empty: string;
}) {
  const [sort, setSort] = useState<DiscussionSort>(initialSort);
  const [pages, setPages] = useState<Partial<Record<DiscussionSort, Loaded>>>({
    [initialSort]: initial,
  });
  // Fresh server data (after a discussion was started or removed) replaces what we hold.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setPages({ [initialSort]: initial });
    setSort(initialSort);
  }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Answers to an old tab or an old click must not overwrite a newer one.
  const request = useRef(0);
  const current = pages[sort];

  async function load(next: DiscussionSort, append: boolean) {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const cursor = append ? (pages[next]?.nextCursor ?? null) : null;
      const page = await discussionsApi.page(source, next, cursor);
      if (id !== request.current) return;
      setPages((all) => ({
        ...all,
        [next]: {
          items: append ? [...(all[next]?.items ?? []), ...page.items] : page.items,
          nextCursor: page.nextCursor,
        },
      }));
    } catch (failure) {
      if (id === request.current) setError(errorMessage(failure));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }

  function choose(next: DiscussionSort) {
    setSort(next);
    setError(null);
    if (pages[next]) {
      request.current += 1; // forget any load still running for another tab
      setLoading(false);
    } else {
      void load(next, false);
    }
  }

  return (
    <div>
      {showTabs ? (
        <div role="tablist" aria-label="Order of discussions" className="flex flex-wrap gap-2">
          {DISCUSSION_SORTS.map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              title={SORT_HINT[value]}
              aria-selected={value === sort}
              onClick={() => choose(value)}
              className={cn(
                'h-8 rounded-full px-3.5 text-sm font-medium ring-1 ring-inset transition-colors',
                value === sort
                  ? 'bg-fg text-bg ring-fg'
                  : 'text-muted ring-line hover:text-fg hover:ring-line-strong',
              )}
            >
              {SORT_LABEL[value]}
            </button>
          ))}
        </div>
      ) : null}

      <div className={showTabs ? 'mt-4' : ''} aria-busy={loading}>
        {current && current.items.length > 0 ? (
          <ul className="divide-y divide-line">
            {current.items.map((item) => (
              <DiscussionRow key={item.id} item={item} showAbout={showAbout} />
            ))}
          </ul>
        ) : current ? (
          <p className="rounded-2xl px-6 py-12 text-center text-muted ring-1 ring-inset ring-line">
            {empty}
          </p>
        ) : loading ? (
          <div className="h-40 animate-pulse rounded-2xl bg-surface-2" />
        ) : null}
        {error ? (
          <Notice tone="danger" className="mt-4">
            {error}
          </Notice>
        ) : null}
      </div>

      {current?.nextCursor ? (
        <button
          type="button"
          onClick={() => void load(sort, true)}
          disabled={loading}
          className="mt-4 text-sm font-medium text-muted hover:text-fg disabled:opacity-60"
        >
          {loading ? (
            'Loading…'
          ) : (
            <>
              More discussions <NextArrow />
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}
