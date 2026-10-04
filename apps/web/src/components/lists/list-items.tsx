'use client';

import type { ListItem } from '@rewatch/contracts';
import Link from 'next/link';
import { useState, type DragEvent } from 'react';
import { Artwork, Portrait } from '@/components/media/artwork';
import { Button } from '@/components/ui/button';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CoverIcon,
  GripIcon,
  PencilIcon,
  TrashIcon,
} from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { dropIndex } from '@/lib/lists';
import { KIND_LABEL, mediaHref, personHref } from '@/lib/media';

const NOTE_MAX = 1000;

/**
 * The works and people of a list, in the owner's order. The owner can drag an
 * item (or use the arrow buttons — they work with a keyboard and on touch
 * screens), jot a note, choose a work as the cover, or remove an item. Others
 * see it read-only.
 */
export function ListItems({
  items,
  ranked,
  editable,
  coverMediaId,
  hasMore,
  loadingMore,
  onMove,
  onRemove,
  onSaveNote,
  onSetCover,
  onLoadMore,
}: {
  items: ListItem[];
  ranked: boolean;
  editable: boolean;
  coverMediaId: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onMove: (id: string, to: number) => void;
  onRemove: (item: ListItem) => void;
  onSaveNote: (item: ListItem, note: string) => void;
  /** Choose the cover (a work's id), or null for "the first one". */
  onSetCover: (mediaId: string | null) => void;
  onLoadMore: () => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const [editingNote, setEditingNote] = useState<string | null>(null);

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
      const to = dropIndex(
        items.map((item) => item.id),
        dragging,
        dropAt.id,
        dropAt.after,
      );
      if (to !== null) onMove(dragging, to);
    }
    setDragging(null);
    setDropAt(null);
  }

  // A plain render function (not a component): a component declared here would be
  // a new type on every render and lose the note being typed.
  function renderRow(item: ListItem, index: number) {
    const title = item.media?.title ?? item.person?.name ?? '';
    const href = item.media ? mediaHref(item.media.address) : personHref(item.person!);
    const isCover = item.media !== null && item.media.id === coverMediaId;
    const indicator =
      dropAt?.id === item.id ? (dropAt.after ? 'border-b-accent' : 'border-t-accent') : '';
    return (
      <li
        key={item.id}
        draggable={editable}
        onDragStart={(event) => {
          if (!editable) return;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', item.id);
          setDragging(item.id);
        }}
        onDragOver={(event) => onDragOver(event, item.id)}
        onDrop={onDrop}
        onDragEnd={() => {
          setDragging(null);
          setDropAt(null);
        }}
        className={cn(
          'flex items-start gap-3 border-y-2 border-transparent border-b-line py-4 sm:gap-4',
          indicator,
          dragging === item.id && 'opacity-40',
        )}
      >
        {editable ? (
          <span
            aria-hidden
            title="Drag to reorder"
            className="mt-4 hidden cursor-grab text-subtle active:cursor-grabbing sm:block"
          >
            <GripIcon className="size-5" />
          </span>
        ) : null}
        {ranked ? (
          <span className="mt-2 w-8 shrink-0 text-right font-display text-2xl tabular-nums text-subtle">
            {item.rank}
          </span>
        ) : null}
        <Link href={href} className="w-14 shrink-0 sm:w-16" aria-hidden tabIndex={-1}>
          {item.media ? (
            <Artwork
              seed={item.media.id}
              kind={item.media.kind}
              title={item.media.title}
              src={item.media.posterUrl}
              caption={item.media.releaseYear ? String(item.media.releaseYear) : null}
              sizes="64px"
              className="w-full"
            />
          ) : (
            <Portrait
              seed={item.person!.id}
              name={item.person!.name}
              src={item.person!.imageUrl}
              size="md"
            />
          )}
        </Link>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <Link href={href} className="font-medium hover:text-accent">
              {title}
            </Link>
            {item.media?.releaseYear ? (
              <span className="text-sm text-subtle">{item.media.releaseYear}</span>
            ) : null}
            {isCover ? (
              <span className="rounded-full px-2 py-0.5 text-xs text-muted ring-1 ring-inset ring-line">
                Cover
              </span>
            ) : null}
          </p>
          <p className="truncate text-sm text-subtle">
            {item.media
              ? [KIND_LABEL[item.media.kind], item.media.byline].filter(Boolean).join(' · ')
              : item.person!.kind === 'group'
                ? 'Group'
                : item.person!.domain === 'music'
                  ? 'Artist'
                  : 'Person'}
          </p>
          {editingNote === item.id ? (
            <textarea
              autoFocus
              rows={2}
              defaultValue={item.note ?? ''}
              maxLength={NOTE_MAX}
              aria-label={`Note for ${title}`}
              placeholder="Why is this here?"
              onBlur={(event) => {
                setEditingNote(null);
                onSaveNote(item, event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setEditingNote(null);
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.currentTarget.blur();
                }
              }}
              className="mt-2 w-full resize-y rounded-lg bg-surface px-3 py-2 text-sm ring-1 ring-inset ring-line focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          ) : item.note ? (
            <p className="mt-2 max-w-prose whitespace-pre-line text-sm text-muted">{item.note}</p>
          ) : null}
        </div>
        {editable ? (
          <div className="flex shrink-0 items-center">
            <IconButton
              label={`Move ${title} up`}
              disabled={index === 0}
              onClick={() => onMove(item.id, index - 1)}
            >
              <ArrowUpIcon className="size-4" />
            </IconButton>
            <IconButton
              label={`Move ${title} down`}
              disabled={index === items.length - 1}
              onClick={() => onMove(item.id, index + 1)}
            >
              <ArrowDownIcon className="size-4" />
            </IconButton>
            {item.media ? (
              <IconButton
                label={isCover ? `Stop using ${title} as the cover` : `Use ${title} as the cover`}
                pressed={isCover}
                onClick={() => onSetCover(isCover ? null : item.media!.id)}
              >
                <CoverIcon className="size-4" />
              </IconButton>
            ) : null}
            <IconButton label={`Edit note for ${title}`} onClick={() => setEditingNote(item.id)}>
              <PencilIcon className="size-4" />
            </IconButton>
            <IconButton
              label={`Remove ${title} from the list`}
              onClick={() => onRemove(item)}
              danger
            >
              <TrashIcon className="size-4" />
            </IconButton>
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <div>
      <ol aria-label="Items in this list" className="flex flex-col">
        {items.map(renderRow)}
      </ol>
      {hasMore ? (
        <div className="mt-8">
          <Button variant="secondary" onClick={onLoadMore} disabled={loadingMore}>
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
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'grid size-9 place-items-center rounded-full transition-colors hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-30',
        pressed ? 'text-accent' : 'text-muted',
        danger ? 'hover:text-danger' : 'hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}
