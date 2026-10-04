'use client';

import { LIST_TITLE_MAX, type MyListEntry } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { CheckIcon, ListIcon, PlusIcon } from '@/components/ui/icons';
import { Modal } from '@/components/ui/modal';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import { itemCountLabel, VISIBILITY_LABEL } from '@/lib/lists';
import { listsApi } from './api';

/**
 * "Add to list" on a work's page: one sheet with all of your lists, a tick on
 * the ones that already hold the work, and a way to start a new list with it.
 */
export function AddToListButton({ media }: { media: { id: string; title: string } }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const changed = useRef(false);

  function close() {
    setOpen(false);
    // The page's "Lists" section may now be out of date.
    if (changed.current) {
      changed.current = false;
      router.refresh();
    }
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <ListIcon className="size-4" />
        Add to list
      </Button>
      <Modal open={open} onClose={close} title="Add to a list" subtitle={media.title} size="sm">
        <Picker media={media} onChanged={() => (changed.current = true)} />
      </Modal>
    </>
  );
}

function Picker({ media, onChanged }: { media: { id: string }; onChanged: () => void }) {
  const [entries, setEntries] = useState<MyListEntry[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listsApi
      .mine(media.id)
      .then((page) => {
        if (cancelled) return;
        setEntries(page.items);
        setTruncated(page.nextCursor !== null);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(errorMessage(failure));
      });
    return () => {
      cancelled = true;
    };
  }, [media.id]);

  const update = (listId: string, change: (entry: MyListEntry) => MyListEntry) =>
    setEntries(
      (current) =>
        current?.map((entry) => (entry.list.id === listId ? change(entry) : entry)) ?? null,
    );

  /** Puts the work in the list, or takes it out. */
  async function toggle(entry: MyListEntry) {
    if (busy) return;
    const { list, itemId } = entry;
    setBusy(list.id);
    setError(null);
    try {
      if (itemId) {
        await listsApi.removeItem(list.id, itemId);
        update(list.id, (current) => ({
          itemId: null,
          list: { ...current.list, itemCount: Math.max(current.list.itemCount - 1, 0) },
        }));
      } else {
        const result = await listsApi.addItem(list.id, { mediaId: media.id });
        update(list.id, (current) => ({
          itemId: result.item.id,
          list: { ...current.list, itemCount: result.itemCount },
        }));
      }
      onChanged();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    const name = title.trim();
    if (!name || creating) return;
    setCreating(true);
    setError(null);
    try {
      const list = await listsApi.create({ title: name, isRanked: false });
      onChanged();
      try {
        const result = await listsApi.addItem(list.id, { mediaId: media.id });
        setEntries((current) => [
          { list: { ...list, itemCount: result.itemCount }, itemId: result.item.id },
          ...(current ?? []),
        ]);
      } catch (failure) {
        setEntries((current) => [{ list, itemId: null }, ...(current ?? [])]);
        setError(`The list was created, but adding to it failed: ${errorMessage(failure)}`);
      }
      setTitle('');
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}

      <form onSubmit={create} className="flex gap-2">
        <label htmlFor="add-to-list-new" className="sr-only">
          Name for a new list
        </label>
        <input
          id="add-to-list-new"
          data-autofocus
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={LIST_TITLE_MAX}
          placeholder="New list…"
          className="h-10 min-w-0 flex-1 rounded-lg bg-surface px-3.5 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <Button type="submit" variant="secondary" disabled={creating || title.trim() === ''}>
          <PlusIcon className="size-4" />
          {creating ? 'Creating…' : 'Create'}
        </Button>
      </form>

      {entries === null ? (
        error ? null : (
          <div aria-busy="true" className="space-y-2">
            <div className="h-12 animate-pulse rounded-lg bg-surface-2" />
            <div className="h-12 animate-pulse rounded-lg bg-surface-2" />
          </div>
        )
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted">You have no lists yet. Name one above to start it.</p>
      ) : (
        <ul aria-label="Your lists" className="-mx-1 max-h-80 divide-y divide-line overflow-y-auto">
          {entries.map((entry) => {
            const held = entry.itemId !== null;
            return (
              <li key={entry.list.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={held}
                  disabled={busy !== null}
                  onClick={() => void toggle(entry)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-surface-2 disabled:opacity-60"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'grid size-5 shrink-0 place-items-center rounded-md ring-1 ring-inset',
                      held ? 'bg-accent text-accent-fg ring-accent' : 'ring-line-strong',
                    )}
                  >
                    {held ? <CheckIcon className="size-3.5" /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{entry.list.title}</span>
                    <span className="block text-xs text-subtle">
                      {itemCountLabel(entry.list.itemCount)}
                      {entry.list.visibility !== 'public'
                        ? ` · ${VISIBILITY_LABEL[entry.list.visibility].label}`
                        : ''}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {truncated ? (
        <p className="text-xs text-subtle">Showing your 100 most recently changed lists.</p>
      ) : null}
    </div>
  );
}
