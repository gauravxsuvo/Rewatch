'use client';

import type { Page, Review, ReviewSort } from '@rewatch/contracts';
import { useRef, useState } from 'react';
import { Notice } from '@/components/ui/notice';
import { errorMessage } from '@/components/tracking/use-tracking';
import { cn } from '@/lib/cn';
import { reviewsApi } from './api';
import { ReviewCard } from './review-card';
import { NextArrow } from '@/components/ui/icons';

const SORTS: Array<{ value: ReviewSort; label: string }> = [
  { value: 'popular', label: 'Popular' },
  { value: 'recent', label: 'Recent' },
  { value: 'friends', label: 'From people you follow' },
];

const EMPTY: Record<ReviewSort, string> = {
  popular: 'No reviews yet. Be the first to write one.',
  recent: 'No reviews yet. Be the first to write one.',
  friends: 'Nobody you follow has reviewed this yet.',
};

interface Loaded {
  items: Review[];
  nextCursor: string | null;
}

/**
 * Reviews of one work, with tabs for popular, recent and friends. The first page
 * of "popular" comes from the server; other tabs and further pages load on demand.
 */
export function ReviewList({
  mediaId,
  initial,
  viewerId,
}: {
  mediaId: string;
  initial: Page<Review>;
  viewerId: string | null;
}) {
  const [sort, setSort] = useState<ReviewSort>('popular');
  const [pages, setPages] = useState<Partial<Record<ReviewSort, Loaded>>>({ popular: initial });
  // Fresh server data (after a review was written or removed) replaces what we hold.
  const [source, setSource] = useState(initial);
  if (source !== initial) {
    setSource(initial);
    setSort('popular');
    setPages({ popular: initial });
  }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Answers to an old tab or an old click must not overwrite a newer one.
  const request = useRef(0);

  const tabs = SORTS.filter((tab) => tab.value !== 'friends' || viewerId !== null);
  const current = pages[sort];

  async function load(next: ReviewSort, append: boolean) {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const cursor = append ? (pages[next]?.nextCursor ?? null) : null;
      const page = await reviewsApi.forMedia(mediaId, next, cursor);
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

  function choose(next: ReviewSort) {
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
      <div role="tablist" aria-label="Order of reviews" className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={tab.value === sort}
            onClick={() => choose(tab.value)}
            className={cn(
              'h-8 rounded-full px-3.5 text-sm font-medium ring-1 ring-inset transition-colors',
              tab.value === sort
                ? 'bg-fg text-bg ring-fg'
                : 'text-muted ring-line hover:text-fg hover:ring-line-strong',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="mt-6 space-y-5" aria-busy={loading}>
        {current && current.items.length > 0 ? (
          current.items.map((review) => (
            <ReviewCard key={review.id} review={review} viewerId={viewerId} context="media" />
          ))
        ) : current ? (
          <p className="rounded-2xl px-6 py-12 text-center text-muted ring-1 ring-inset ring-line">
            {EMPTY[sort]}
          </p>
        ) : loading ? (
          <div className="h-40 animate-pulse rounded-2xl bg-surface-2" />
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>

      {current?.nextCursor ? (
        <button
          type="button"
          onClick={() => void load(sort, true)}
          disabled={loading}
          className="mt-6 text-sm font-medium text-muted hover:text-fg disabled:opacity-60"
        >
          {loading ? (
            'Loading…'
          ) : (
            <>
              More reviews <NextArrow />
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}
