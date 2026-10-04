'use client';

import type { BacklogItem, Page } from '@rewatch/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type DragEvent } from 'react';
import { Artwork } from '@/components/media/artwork';
import { Button } from '@/components/ui/button';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  GripIcon,
  NextArrow,
  PencilIcon,
  TrashIcon,
} from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { cn } from '@/lib/cn';
import { formatRelative } from '@/lib/format';
import { KIND_LABEL, mediaHref } from '@/lib/media';
import { completedLabel } from '@/lib/tracking';
import { errorMessage, trackingApi } from './use-tracking';

const NOTE_MAX = 280;

/**
 * A backlog in the order the owner chose. The owner can drag items (or use the
 * arrow buttons, which work with a keyboard and on touch screens), jot a note,
 * mark something done, or remove it. Others see it read-only.
 */
export function BacklogList({
  username,
  initial,
  nextCursor: initialCursor,
  self,
  reorderable,
  listQuery,
}: {
  username: string;
  initial: BacklogItem[];
  nextCursor: string | null;
  self: boolean;
  /** Only the "my order" view can be reordered. */
  reorderable: boolean;
  /** The kind / sort query this list was loaded with (for "Load more"). */
  listQuery: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [cursor, setCursor] = useState(initialCursor);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const [editingNote, setEditingNote] = useState<string | null>(null);
  const tail = useRef<Promise<unknown>>(Promise.resolve());
  const canReorder = self && reorderable;

  // Filters and sorting load a fresh list.
  const [source, setSource] = useState(initial);
  if (source !== initial) {
    setSource(initial);
    setItems(initial);
    setCursor(initialCursor);
  }

  /** Runs requests in order, so quick successive moves reach the server as made. */
  function enqueue(task: () => Promise<unknown>, rollback: () => void) {
    tail.current = tail.current.then(async () => {
      try {
        await task();
        router.refresh();
      } catch (failure) {
        setError(errorMessage(failure));
        rollback();
      }
    });
  }

  function place(id: string, to: number) {
    const from = items.findIndex((item) => item.media.id === id);
    if (from < 0 || to < 0 || to >= items.length || from === to) return;
    const previous = items;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    setItems(next);
    setError(null);
    const above = next[to - 1];
    enqueue(
      () =>
        apiClient(`/me/backlog/${id}`, {
          method: 'PATCH',
          body: above ? { after: above.media.id } : { to: 'first' },
        }),
      () => setItems(previous),
    );
  }

  function remove(item: BacklogItem, done = false) {
    const previous = items;
    setItems((current) => current.filter((entry) => entry.media.id !== item.media.id));
    setError(null);
    enqueue(
      () =>
        done
          ? trackingApi.setState(item.media.id, { status: 'completed' }) // leaves the backlog by itself
          : trackingApi.removeFromBacklog(item.media.id),
      () => setItems(previous),
    );
  }

  function saveNote(item: BacklogItem, note: string) {
    setEditingNote(null);
    const trimmed = note.trim();
    if (trimmed === (item.note ?? '')) return;
    const previous = items;
    setItems((current) =>
      current.map((entry) =>
        entry.media.id === item.media.id ? { ...entry, note: trimmed || null } : entry,
      ),
    );
    enqueue(
      () => apiClient(`/me/backlog/${item.media.id}`, { method: 'PATCH', body: { note: trimmed } }),
      () => setItems(previous),
    );
  }

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    setError(null);
    try {
      const query = new URLSearchParams(listQuery);
      query.set('limit', '50');
      query.set('cursor', cursor);
      const page = await apiClient<Page<BacklogItem>>(`/users/${username}/backlog?${query}`);
      setItems((current) => {
        const seen = new Set(current.map((item) => item.media.id));
        return [...current, ...page.items.filter((item) => !seen.has(item.media.id))];
      });
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoadingMore(false);
    }
  }

  function onDragOver(event: DragEvent<HTMLElement>, id: string) {
    if (!dragging || dragging === id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const box = event.currentTarget.getBoundingClientRect();
    setDropAt({ id, after: event.clientY > box.top + box.height / 2 });
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    if (dragging && dropAt) {
      const target = items.findIndex((item) => item.media.id === dropAt.id);
      const from = items.findIndex((item) => item.media.id === dragging);
      if (target >= 0 && from >= 0) {
        // Index in the list once the dragged item has left its old place.
        let to = target + (dropAt.after ? 1 : 0);
        if (from < to) to -= 1;
        place(dragging, to);
      }
    }
    setDragging(null);
    setDropAt(null);
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
        <p className="font-display text-2xl">{self ? 'Your backlog is empty' : 'Nothing queued'}</p>
        <p className="mx-auto mt-2 max-w-sm text-muted">
          {self
            ? 'Press “Backlog” on any film, series or album to line it up for later.'
            : 'There is nothing here to show.'}
        </p>
        {self ? (
          <Link
            href="/browse"
            className="mt-5 inline-block text-sm font-medium text-accent hover:underline"
          >
            Browse the catalogue <NextArrow />
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      {error ? (
        <Notice tone="danger" className="mb-5">
          {error}
        </Notice>
      ) : null}
      <ol className="flex flex-col">
        {items.map((item, index) => {
          const id = item.media.id;
          const verb =
            item.media.kind === 'album' || item.media.kind === 'track' ? 'listen' : 'watch';
          const indicator =
            dropAt?.id === id ? (dropAt.after ? 'border-b-accent' : 'border-t-accent') : '';
          return (
            <li
              key={id}
              draggable={canReorder}
              onDragStart={(event) => {
                if (!canReorder) return;
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', id);
                setDragging(id);
              }}
              onDragOver={(event) => onDragOver(event, id)}
              onDrop={onDrop}
              onDragEnd={() => {
                setDragging(null);
                setDropAt(null);
              }}
              className={cn(
                'group flex items-start gap-3 border-y-2 border-transparent border-b-line py-4 sm:gap-4',
                indicator,
                dragging === id && 'opacity-40',
              )}
            >
              {canReorder ? (
                <span
                  aria-hidden
                  title="Drag to reorder"
                  className="mt-4 hidden cursor-grab text-subtle active:cursor-grabbing sm:block"
                >
                  <GripIcon className="size-5" />
                </span>
              ) : null}
              <span className="mt-3 w-6 shrink-0 text-right text-sm tabular-nums text-subtle">
                {reorderable ? index + 1 : ''}
              </span>
              <Link href={mediaHref(item.media.address)} className="w-14 shrink-0 sm:w-16">
                <Artwork
                  seed={id}
                  kind={item.media.kind}
                  title={item.media.title}
                  src={item.media.posterUrl}
                  caption={item.media.releaseYear ? String(item.media.releaseYear) : null}
                  sizes="64px"
                  className="w-full"
                />
              </Link>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <Link
                    href={mediaHref(item.media.address)}
                    className="font-medium hover:text-accent"
                  >
                    {item.media.title}
                  </Link>
                  {item.media.releaseYear ? (
                    <span className="text-sm text-subtle">{item.media.releaseYear}</span>
                  ) : null}
                </p>
                <p className="truncate text-sm text-subtle">
                  {[KIND_LABEL[item.media.kind], item.media.byline].filter(Boolean).join(' · ')}
                </p>
                {editingNote === id ? (
                  <input
                    autoFocus
                    defaultValue={item.note ?? ''}
                    maxLength={NOTE_MAX}
                    aria-label={`Note for ${item.media.title}`}
                    placeholder="Why is this on your list?"
                    onBlur={(event) => saveNote(item, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                      if (event.key === 'Escape') setEditingNote(null);
                    }}
                    className="mt-2 h-9 w-full rounded-lg bg-surface px-3 text-sm ring-1 ring-inset ring-line focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                ) : item.note ? (
                  <p className="mt-2 max-w-prose whitespace-pre-line text-sm text-muted">
                    {item.note}
                  </p>
                ) : null}
                <p className="mt-1.5 text-xs text-subtle">Added {formatRelative(item.addedAt)}</p>
              </div>
              {self ? (
                <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => remove(item, true)}
                    title={`Mark as ${completedLabel(verb).toLowerCase()} and remove from the backlog`}
                  >
                    <CheckIcon className="size-4" />
                    <span className="hidden sm:inline">{completedLabel(verb)}</span>
                    <span className="sr-only sm:hidden">{completedLabel(verb)}</span>
                  </Button>
                  <div className="flex items-center">
                    {canReorder ? (
                      <>
                        <IconButton
                          label={`Move ${item.media.title} up`}
                          disabled={index === 0}
                          onClick={() => place(id, index - 1)}
                        >
                          <ArrowUpIcon className="size-4" />
                        </IconButton>
                        <IconButton
                          label={`Move ${item.media.title} down`}
                          disabled={index === items.length - 1}
                          onClick={() => place(id, index + 1)}
                        >
                          <ArrowDownIcon className="size-4" />
                        </IconButton>
                      </>
                    ) : null}
                    <IconButton
                      label={`Edit note for ${item.media.title}`}
                      onClick={() => setEditingNote(id)}
                    >
                      <PencilIcon className="size-4" />
                    </IconButton>
                    <IconButton
                      label={`Remove ${item.media.title} from the backlog`}
                      onClick={() => remove(item)}
                      danger
                    >
                      <TrashIcon className="size-4" />
                    </IconButton>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {cursor ? (
        <div className="mt-8">
          <Button variant="secondary" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-30',
        danger ? 'hover:text-danger' : 'hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}
