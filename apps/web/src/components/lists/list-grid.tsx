'use client';

import type { List, ListSort, Page } from '@rewatch/contracts';
import { useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { listsApi } from './api';
import { ListCard } from './list-card';

/** Where a grid's lists come from, so it can fetch the next page itself. */
export type ListSource =
  | { of: 'user'; username: string; sort: ListSort }
  | { of: 'media'; mediaId: string; sort: ListSort }
  | { of: 'saved' };

function loadFrom(source: ListSource, cursor: string): Promise<Page<List>> {
  switch (source.of) {
    case 'user':
      return listsApi.forUser(source.username, source.sort, cursor);
    case 'media':
      return listsApi.forMedia(source.mediaId, source.sort, cursor);
    case 'saved':
      return listsApi.saved(cursor);
  }
}

/** A responsive grid of list cards that loads further pages on request. */
export function ListGrid({
  initial,
  source: origin,
  showOwner,
  showVisibility,
  empty,
}: {
  initial: Page<List>;
  source: ListSource;
  showOwner?: boolean;
  showVisibility?: boolean;
  empty: string;
}) {
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A different first page (another sort, a refresh) replaces what is shown.
  const [source, setSource] = useState(initial);
  if (source !== initial) {
    setSource(initial);
    setItems(initial.items);
    setCursor(initial.nextCursor);
  }

  async function more() {
    if (!cursor) return;
    setLoading(true);
    setError(null);
    try {
      const page = await loadFrom(origin, cursor);
      setItems((current) => {
        const seen = new Set(current.map((list) => list.id));
        return [...current, ...page.items.filter((list) => !seen.has(list.id))];
      });
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  if (items.length === 0) {
    return (
      <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
        {empty}
      </p>
    );
  }
  return (
    <div>
      <div className="grid gap-x-6 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((list) => (
          <ListCard
            key={list.id}
            list={list}
            showOwner={showOwner}
            showVisibility={showVisibility}
          />
        ))}
      </div>
      {error ? (
        <Notice tone="danger" className="mt-6">
          {error}
        </Notice>
      ) : null}
      {cursor ? (
        <div className="mt-10">
          <Button variant="secondary" onClick={() => void more()} disabled={loading}>
            {loading ? 'Loading…' : 'Show more'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
