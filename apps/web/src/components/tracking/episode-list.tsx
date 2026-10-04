'use client';

import type { MediaProgressDetail, MediaSummary } from '@rewatch/contracts';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { CheckIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format';
import { mediaHref } from '@/lib/media';
import { trackingApi, useTracked } from './use-tracking';

/**
 * A season's episodes. Signed-in viewers get a checklist: tick episodes off,
 * mark everything up to one as watched, or mark / clear the whole season.
 */
export function EpisodeList({
  season,
  episodes,
  signedIn,
}: {
  season: { id: string };
  episodes: MediaSummary[];
  signedIn: boolean;
}) {
  const tracked = useTracked<MediaProgressDetail>(
    signedIn ? () => trackingApi.progress(season.id) : null,
  );
  const watched = new Set(tracked.data?.children.map((child) => child.id) ?? []);
  const total = tracked.data?.total ?? 0;
  const done = tracked.data?.completed ?? 0;

  function toggle(episode: MediaSummary) {
    const isWatched = watched.has(episode.id);
    void tracked.change(
      (current) => ({
        ...current,
        completed: current.completed + (isWatched ? -1 : 1),
        children: isWatched
          ? current.children.filter((child) => child.id !== episode.id)
          : [...current.children, { id: episode.id, completed: 1, total: 1 }],
      }),
      () => trackingApi.setState(episode.id, { status: isWatched ? null : 'completed' }),
      (_result, current) => current,
    );
  }

  const markThrough = (episode: MediaSummary) =>
    tracked.change(
      null,
      () => trackingApi.setProgress(season.id, { mode: 'complete', through: episode.id }),
      (result) => result.progress,
    );

  const markAll = () =>
    tracked.change(
      null,
      () => trackingApi.setProgress(season.id, { mode: 'complete' }),
      (result) => result.progress,
    );

  const clearAll = () => {
    if (!window.confirm('Clear every episode you have marked as watched in this season?')) return;
    void tracked.change(
      null,
      () => trackingApi.setProgress(season.id, { mode: 'clear' }),
      (result) => result.progress,
    );
  };

  return (
    <div>
      {signedIn && tracked.data ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted" aria-live="polite">
            {done} of {total} watched
          </p>
          <div className="flex gap-2">
            {done < total ? (
              <Button size="sm" variant="secondary" onClick={() => void markAll()}>
                Mark season watched
              </Button>
            ) : null}
            {done > 0 ? (
              <Button size="sm" variant="ghost" onClick={clearAll}>
                Clear
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {tracked.error ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {tracked.error}
        </p>
      ) : null}
      <ol className="divide-y divide-line rounded-xl ring-1 ring-line">
        {episodes.map((episode) => {
          const isWatched = watched.has(episode.id);
          return (
            <li key={episode.id} className="group flex items-center gap-2 pr-3 hover:bg-surface-2">
              <Link
                href={mediaHref(episode.address)}
                className="flex min-w-0 flex-1 items-baseline gap-4 px-4 py-3.5"
              >
                <span className="w-7 shrink-0 text-right text-sm tabular-nums text-subtle">
                  {episode.position}
                </span>
                <span
                  className={cn(
                    'block min-w-0 flex-1 truncate font-medium group-hover:text-accent',
                    isWatched && 'text-muted',
                  )}
                >
                  {episode.title}
                </span>
                {episode.releaseDate ? (
                  <span className="hidden shrink-0 text-sm text-subtle sm:block">
                    {formatDate(episode.releaseDate)}
                  </span>
                ) : null}
              </Link>
              {signedIn && tracked.data ? (
                <>
                  {isWatched ? null : (
                    <button
                      type="button"
                      onClick={() => void markThrough(episode)}
                      className="hidden rounded-full px-3 py-1 text-xs font-medium text-subtle opacity-0 transition-opacity hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 sm:inline-flex"
                    >
                      Watched up to here
                    </button>
                  )}
                  <button
                    type="button"
                    aria-pressed={isWatched}
                    aria-label={`${isWatched ? 'Unmark' : 'Mark'} episode ${episode.position}, ${episode.title}, as watched`}
                    onClick={() => toggle(episode)}
                    className={cn(
                      'grid size-9 shrink-0 place-items-center rounded-full ring-1 ring-inset transition-colors',
                      isWatched
                        ? 'bg-accent text-accent-fg ring-accent'
                        : 'text-subtle ring-line hover:text-fg hover:ring-line-strong',
                    )}
                  >
                    <CheckIcon className="size-4" />
                  </button>
                </>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
