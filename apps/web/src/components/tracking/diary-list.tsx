'use client';

import type { DiaryEntry } from '@rewatch/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Artwork } from '@/components/media/artwork';
import { HeartIcon, PencilIcon, RepeatIcon, TrashIcon } from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { cn } from '@/lib/cn';
import { mediaHref } from '@/lib/media';
import { reviewHref } from '@/lib/reviews';
import { formatDay, groupByMonth } from '@/lib/tracking';
import { EntryDialog } from './entry-dialog';
import { Stars } from './stars';
import { errorMessage } from './use-tracking';

/** A diary, grouped by month. The owner can edit and delete entries. */
export function DiaryList({
  entries: initial,
  self,
  empty,
  username,
}: {
  entries: DiaryEntry[];
  self: boolean;
  empty: string;
  /** Whose diary this is (for the links to their reviews). */
  username: string;
}) {
  const router = useRouter();
  const [entries, setEntries] = useState(initial);
  const [editing, setEditing] = useState<DiaryEntry | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A new page of results (filters, cursor) replaces the list.
  const [source, setSource] = useState(initial);
  if (source !== initial) {
    setSource(initial);
    setEntries(initial);
  }

  async function remove(entry: DiaryEntry) {
    if (!window.confirm(`Delete this diary entry for “${entry.media.title}”?`)) return;
    setError(null);
    try {
      await apiClient(`/me/diary/${entry.id}`, { method: 'DELETE' });
      setEntries((current) => current.filter((item) => item.id !== entry.id));
      router.refresh();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  if (entries.length === 0) {
    return (
      <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
        {empty}
      </p>
    );
  }

  const verb = (entry: DiaryEntry) =>
    entry.media.kind === 'album' || entry.media.kind === 'track' ? 'listen' : 'watch';

  return (
    <div>
      {error ? (
        <Notice tone="danger" className="mb-6">
          {error}
        </Notice>
      ) : null}
      {groupByMonth(entries).map((group) => (
        <section key={group.key} aria-labelledby={`month-${group.key}`} className="mb-10 last:mb-0">
          <h2
            id={`month-${group.key}`}
            className="mb-2 border-b border-line pb-2 text-sm font-medium uppercase tracking-wider text-subtle"
          >
            {group.label}
          </h2>
          <ol className="divide-y divide-line">
            {group.entries.map((entry) => {
              const when = formatDay(entry.consumedOn);
              return (
                <li key={entry.id} className="group flex items-start gap-4 py-4">
                  <div
                    className="w-10 shrink-0 pt-1 text-center"
                    aria-label={`Logged ${entry.consumedOn}`}
                  >
                    <p className="font-display text-2xl leading-none tabular-nums">{when.day}</p>
                    <p className="mt-1 text-xs uppercase text-subtle">{when.weekday}</p>
                  </div>
                  <Link href={mediaHref(entry.media.address)} className="w-12 shrink-0">
                    <Artwork
                      seed={entry.media.id}
                      kind={entry.media.kind}
                      title={entry.media.title}
                      src={entry.media.posterUrl}
                      caption={entry.media.releaseYear ? String(entry.media.releaseYear) : null}
                      sizes="48px"
                      className="w-12"
                    />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <Link
                        href={mediaHref(entry.media.address)}
                        className="truncate font-medium hover:text-accent"
                      >
                        {entry.media.title}
                      </Link>
                      {entry.media.releaseYear ? (
                        <span className="text-sm text-subtle">{entry.media.releaseYear}</span>
                      ) : null}
                    </p>
                    {entry.media.byline ? (
                      <p className="truncate text-sm text-subtle">{entry.media.byline}</p>
                    ) : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                      {entry.rating !== null ? (
                        <Stars rating={entry.rating} className="text-base" />
                      ) : null}
                      {entry.liked ? (
                        <span className="inline-flex items-center gap-1 text-accent" title="Liked">
                          <HeartIcon filled className="size-4" />
                          <span className="sr-only">Liked</span>
                        </span>
                      ) : null}
                      {entry.reviewId ? (
                        <Link
                          href={reviewHref(username, entry.reviewId)}
                          className="text-xs font-medium text-accent underline underline-offset-4"
                        >
                          Review
                        </Link>
                      ) : null}
                      {entry.isRepeat ? (
                        <span
                          className="inline-flex items-center gap-1 text-subtle"
                          title={verb(entry) === 'listen' ? 'Listened before' : 'Rewatch'}
                        >
                          <RepeatIcon className="size-4" />
                          <span className="text-xs">
                            {verb(entry) === 'listen' ? 'Relisten' : 'Rewatch'}
                          </span>
                        </span>
                      ) : null}
                    </div>
                    {entry.note ? (
                      <p className="mt-2 max-w-prose whitespace-pre-line text-[15px] leading-relaxed text-muted">
                        {entry.note}
                      </p>
                    ) : null}
                  </div>
                  {self ? (
                    <div
                      className={cn(
                        'flex shrink-0 gap-1 opacity-100 transition-opacity sm:opacity-0',
                        'sm:group-focus-within:opacity-100 sm:group-hover:opacity-100',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setEditing(entry)}
                        aria-label={`Edit entry for ${entry.media.title}`}
                        className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
                      >
                        <PencilIcon className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void remove(entry)}
                        aria-label={`Delete entry for ${entry.media.title}`}
                        className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-danger"
                      >
                        <TrashIcon className="size-4" />
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </section>
      ))}

      {editing ? (
        <EntryDialog
          open
          onClose={() => setEditing(null)}
          title="Edit entry"
          subtitle={`${editing.media.title}. This changes this entry only, not your current rating.`}
          submitLabel="Save"
          verb={verb(editing)}
          initial={{
            consumedOn: editing.consumedOn,
            isRepeat: editing.isRepeat,
            rating: editing.rating,
            liked: editing.liked ?? false,
            note: editing.note ?? '',
          }}
          onSubmit={async (values) => {
            const updated = await apiClient<DiaryEntry>(`/me/diary/${editing.id}`, {
              method: 'PATCH',
              body: {
                consumedOn: values.consumedOn,
                isRepeat: values.isRepeat,
                rating: values.rating,
                liked: values.liked,
                note: values.note,
              },
            });
            setEntries((current) => {
              const next = current.map((item) => (item.id === updated.id ? updated : item));
              // The date may have moved it: keep the list newest first.
              return next.sort((a, b) =>
                a.consumedOn === b.consumedOn ? 0 : a.consumedOn < b.consumedOn ? 1 : -1,
              );
            });
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
