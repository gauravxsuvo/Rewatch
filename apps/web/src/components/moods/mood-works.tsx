'use client';

import type { MoodPage } from '@rewatch/contracts';
import { useState } from 'react';
import { MediaCard } from '@/components/media/media-card';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { StarGlyph } from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { ratingLine } from '@/lib/discovery';
import { fitBasis, fitWord, type MoodsKind } from '@/lib/moods';

const STEP = 24;

/** The works of a mood, best fit first, with a button for the next ones. */
export function MoodWorks({
  slug,
  kind,
  showSeen,
  initial,
}: {
  slug: string;
  kind?: MoodsKind;
  showSeen: boolean;
  initial: MoodPage;
}) {
  const [items, setItems] = useState(initial.items);
  const [hasMore, setHasMore] = useState(initial.hasMore);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function more() {
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({ limit: String(STEP), offset: String(items.length) });
      if (kind) query.set('kind', kind);
      if (showSeen) query.set('seen', 'show');
      const page = await apiClient<MoodPage>(`/moods/${slug}?${query}`);
      setItems((current) => {
        const seen = new Set(current.map((work) => work.media.id));
        return [...current, ...page.items.filter((work) => !seen.has(work.media.id))];
      });
      setHasMore(page.hasMore);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  if (items.length === 0) {
    return (
      <p className="mt-10 rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
        {initial.hidingSeen
          ? 'Nothing here that you have not already watched, queued or hidden. Show everything to see it all.'
          : 'No works have this mood yet. Rate something, and tell others how it feels.'}
      </p>
    );
  }

  return (
    <div>
      <ul className="mt-8 grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
        {items.map((work) => {
          const rating = ratingLine(work.ratingAverage, work.ratingCount);
          return (
            <li key={work.media.id} className="min-w-0">
              <MediaCard media={work.media} uniform />
              <p className="mt-1 text-xs font-medium text-(--mood-ink) dark:brightness-125">
                {fitWord(work.fit)}
              </p>
              <p className="text-xs text-subtle">{fitBasis(work.votes)}</p>
              {rating ? (
                <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-subtle">
                  <StarGlyph className="size-3 text-star" />
                  {rating}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {error ? (
        <Notice tone="danger" className="mt-6">
          {error}
        </Notice>
      ) : null}
      {hasMore ? (
        <div className="mt-10 flex justify-center">
          <Button variant="secondary" onClick={more} disabled={loading}>
            {loading ? 'Loading…' : 'Show more'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
