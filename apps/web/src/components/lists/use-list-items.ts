'use client';

import type { List, ListItem, Page } from '@rewatch/contracts';
import { useRef, useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { placement } from '@/lib/lists';
import { listsApi } from './api';

/** The parts of a list that its items change. */
export interface ListMeta {
  version: number;
  itemCount: number;
  coverMediaId: string | null;
}

const withRanks = (items: ListItem[]): ListItem[] =>
  items.map((item, index) => (item.rank === index + 1 ? item : { ...item, rank: index + 1 }));

/**
 * A list's items as the owner edits them. Changes show at once and are sent in
 * order, so quick successive moves reach the server as made; one that fails is
 * undone and reported. Adding waits for the server (which decides the place).
 */
export function useListItems(list: List, initial: Page<ListItem>) {
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [meta, setMeta] = useState<ListMeta>({
    version: list.version,
    itemCount: list.itemCount,
    coverMediaId: list.coverMediaId,
  });
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const tail = useRef<Promise<unknown>>(Promise.resolve());

  /** Runs `task` after everything queued before it. */
  function run<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.current.then(task);
    tail.current = result.catch(() => undefined);
    return result;
  }

  /**
   * Runs a change that is already on screen; if it fails, puts things back. A
   * task that cannot say the list's new version (a delete) lets it count up by one.
   */
  function commit(task: () => Promise<{ version: number } | null>, rollback: () => void) {
    setError(null);
    run(task)
      .then((result) =>
        setMeta((current) => ({ ...current, version: result?.version ?? current.version + 1 })),
      )
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
        rollback();
      });
  }

  /** Moves an item to index `to` of the items shown. */
  function move(id: string, to: number) {
    const moved = placement(
      items.map((item) => item.id),
      id,
      to,
    );
    if (!moved) return;
    const previous = items;
    const byId = new Map(items.map((item) => [item.id, item]));
    setItems(withRanks(moved.order.map((itemId) => byId.get(itemId)!)));
    commit(
      () => listsApi.updateItem(list.id, id, moved.body),
      () => setItems(previous),
    );
  }

  function remove(item: ListItem) {
    const previous = { items, meta };
    setItems((current) => withRanks(current.filter((entry) => entry.id !== item.id)));
    setMeta((current) => ({
      ...current,
      itemCount: Math.max(current.itemCount - 1, 0),
      coverMediaId: item.media?.id === current.coverMediaId ? null : current.coverMediaId,
    }));
    commit(
      async () => {
        await listsApi.removeItem(list.id, item.id);
        return null;
      },
      () => {
        setItems(previous.items);
        setMeta(previous.meta);
      },
    );
  }

  function saveNote(item: ListItem, note: string) {
    const trimmed = note.trim();
    if (trimmed === (item.note ?? '')) return;
    const previous = items;
    setItems((current) =>
      current.map((entry) => (entry.id === item.id ? { ...entry, note: trimmed || null } : entry)),
    );
    commit(
      () => listsApi.updateItem(list.id, item.id, { note: trimmed }),
      () => setItems(previous),
    );
  }

  /** The work that stands for the list; null goes back to "the first one". */
  function setCover(mediaId: string | null) {
    const previous = meta.coverMediaId;
    setMeta((current) => ({ ...current, coverMediaId: mediaId }));
    commit(
      () => listsApi.update(list.id, { coverMediaId: mediaId }),
      () => setMeta((current) => ({ ...current, coverMediaId: previous })),
    );
  }

  /**
   * Adds a work or person at the end. Rejects with the API's error, so the
   * caller can say what went wrong next to what was being added.
   */
  async function add(subject: { mediaId: string } | { personId: string }): Promise<void> {
    setError(null);
    const result = await run(() => listsApi.addItem(list.id, subject));
    setMeta((current) => ({
      ...current,
      version: result.version,
      itemCount: result.itemCount,
    }));
    // With more items still to load, the new one belongs beyond what is on screen.
    if (cursor === null) setItems((current) => withRanks([...current, result.item]));
  }

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await listsApi.items(list.id, cursor);
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return withRanks([...current, ...page.items.filter((item) => !seen.has(item.id))]);
      });
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoadingMore(false);
    }
  }

  return {
    items,
    cursor,
    meta,
    error,
    loadingMore,
    move,
    remove,
    saveNote,
    setCover,
    add,
    loadMore,
    /** The list's version after the owner saved its details elsewhere on the page. */
    setVersion: (version: number) => setMeta((current) => ({ ...current, version })),
    clearError: () => setError(null),
  };
}
