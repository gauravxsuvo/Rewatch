'use client';

import {
  BACKLOG_KINDS,
  type MediaKind,
  type MediaState,
  type Page,
  type Review,
  type TrackStatus,
} from '@rewatch/contracts';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, ButtonLink } from '@/components/ui/button';
import { BookmarkIcon, CheckIcon, HeartIcon } from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { AddToListButton } from '@/components/lists/add-to-list';
import { reviewsApi } from '@/components/reviews/api';
import { ReviewEditor } from '@/components/reviews/review-editor';
import { cn } from '@/lib/cn';
import { reviewHref } from '@/lib/reviews';
import {
  completedLabel,
  formatCalendarDate,
  localDate,
  percent,
  progressLabel,
  statusLabel,
} from '@/lib/tracking';
import { EntryDialog, type EntryValues } from './entry-dialog';
import { RatingInput } from './stars';
import { trackingApi, useTracked } from './use-tracking';

function Toggle({
  pressed,
  onClick,
  disabled,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium ring-1 ring-inset transition-colors disabled:opacity-60',
        pressed
          ? 'bg-accent/10 text-accent ring-accent/40'
          : 'bg-surface-2 text-muted ring-line hover:text-fg hover:ring-line-strong',
      )}
    >
      {children}
    </button>
  );
}

/** Keyboard shortcut: pressing "l" outside a text field opens the log sheet. */
function useLogShortcut(onOpen: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== 'l' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, dialog, [contenteditable="true"]')) return;
      event.preventDefault();
      onOpen();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [enabled, onOpen]);
}

const CONTAINER_STATUS_ORDER: TrackStatus[] = ['in_progress', 'completed', 'paused', 'dropped'];

/**
 * "Your activity" on a media page: rate, like, mark watched or listened, queue,
 * log it with a date and note, and — for series and seasons — your status and
 * progress. Signed-out visitors get an invitation instead.
 */
export function TrackerPanel({
  media,
  signedIn,
  returnTo,
  diaryHref,
  username,
}: {
  media: { id: string; kind: MediaKind; title: string };
  signedIn: boolean;
  /** Where to come back to after signing in. */
  returnTo: string;
  /** The viewer's own diary. */
  diaryHref: string | null;
  /** The viewer's username, for the link to their review. */
  username: string | null;
}) {
  const tracked = useTracked<MediaState>(signedIn ? () => trackingApi.state(media.id) : null);
  const state = tracked.data;
  const myReview = useTracked<Page<Review>>(signedIn ? () => reviewsApi.mine(media.id) : null);
  const review = myReview.data?.items[0] ?? null;
  const [reviewing, setReviewing] = useState(false);
  const [logging, setLogging] = useState(false);
  const [logged, setLogged] = useState(false);
  useLogShortcut(() => setLogging(true), signedIn && state !== null);
  useEffect(() => {
    if (!logged) return;
    const timer = setTimeout(() => setLogged(false), 3500);
    return () => clearTimeout(timer);
  }, [logged]);

  if (!signedIn) {
    const next = encodeURIComponent(returnTo);
    return (
      <section
        aria-label="Your activity"
        className="rounded-2xl bg-surface p-5 ring-1 ring-line sm:p-6"
      >
        <p className="font-display text-xl">Keep track of it</p>
        <p className="mt-1.5 text-sm text-muted">
          Log, rate and queue what you watch and listen to — it all lives in your diary.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <ButtonLink href={`/signup?next=${next}`}>Sign up</ButtonLink>
          <ButtonLink href={`/login?next=${next}`} variant="secondary">
            Log in
          </ButtonLink>
        </div>
      </section>
    );
  }

  if (!state) {
    return (
      <section
        aria-label="Your activity"
        aria-busy={tracked.loading}
        className="min-h-40 rounded-2xl bg-surface p-5 ring-1 ring-line sm:p-6"
      >
        {tracked.error ? (
          <Notice tone="danger">{tracked.error}</Notice>
        ) : (
          <div className="space-y-4">
            <div className="h-6 w-40 animate-pulse rounded-md bg-surface-2" />
            <div className="h-10 w-full max-w-sm animate-pulse rounded-full bg-surface-2" />
          </div>
        )}
      </section>
    );
  }

  const container = state.progress !== null;
  const canQueue = (BACKLOG_KINDS as readonly MediaKind[]).includes(state.kind);
  const done = state.status === 'completed';

  const setStatus = (status: TrackStatus | null) =>
    tracked.change(
      (current) => ({
        ...current,
        status,
        progress:
          current.progress && (status === 'completed' || status === null)
            ? {
                ...current.progress,
                completed: status === 'completed' ? current.progress.total : 0,
              }
            : current.progress,
        inBacklog:
          current.inBacklog && (status === 'completed' || status === 'in_progress')
            ? false
            : current.inBacklog,
      }),
      () => trackingApi.setState(state.mediaId, { status }),
      (result) => result,
    );

  const rate = (rating: number | null) =>
    tracked.change(
      (current) => ({ ...current, rating }),
      () => trackingApi.setState(state.mediaId, { rating }),
      (result) => result,
    );

  const like = () =>
    tracked.change(
      (current) => ({ ...current, liked: !current.liked }),
      () => trackingApi.setState(state.mediaId, { liked: !state.liked }),
      (result) => result,
    );

  const queue = () =>
    tracked.change(
      (current) => ({ ...current, inBacklog: !current.inBacklog }),
      () =>
        state.inBacklog
          ? trackingApi.removeFromBacklog(state.mediaId)
          : trackingApi.addToBacklog(state.mediaId),
      (_result, current) => current,
    );

  function chooseStatus(value: string) {
    const status = value === '' ? null : (value as TrackStatus);
    if (
      status === null &&
      state!.progress &&
      state!.progress.completed > 0 &&
      !window.confirm('This clears the episodes you have marked as watched. Continue?')
    ) {
      return;
    }
    void setStatus(status);
  }

  const initialEntry: EntryValues = {
    consumedOn: localDate(),
    isRepeat: state.completionCount > 0,
    rating: state.rating,
    liked: state.liked,
    note: '',
  };

  return (
    <section
      aria-label="Your activity"
      className="rounded-2xl bg-surface p-5 ring-1 ring-line sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <RatingInput value={state.rating} onChange={(rating) => void rate(rating)} />
        <div className="flex flex-wrap items-center gap-2">
          {container ? null : (
            <Toggle pressed={done} onClick={() => void setStatus(done ? null : 'completed')}>
              <CheckIcon className="size-4" />
              {completedLabel(state.verb)}
            </Toggle>
          )}
          <Toggle pressed={state.liked} onClick={() => void like()}>
            <HeartIcon filled={state.liked} className="size-4" />
            Like
          </Toggle>
          {canQueue ? (
            <Toggle pressed={state.inBacklog} onClick={() => void queue()}>
              <BookmarkIcon filled={state.inBacklog} className="size-4" />
              Backlog
            </Toggle>
          ) : null}
          <AddToListButton media={media} />
          <Button onClick={() => setLogging(true)} title="Press L">
            Log…
          </Button>
        </div>
      </div>

      {container && state.progress ? (
        <div className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-6">
          <label className="flex items-center gap-3 text-sm">
            <span className="font-medium">Status</span>
            <select
              value={state.status ?? ''}
              onChange={(event) => chooseStatus(event.target.value)}
              className="h-10 rounded-lg bg-surface px-3 text-sm ring-1 ring-inset ring-line hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <option value="">{statusLabel(null, state.verb)}</option>
              {CONTAINER_STATUS_ORDER.filter((status) =>
                state.allowedStatuses.includes(status),
              ).map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status, state.verb)}
                </option>
              ))}
            </select>
          </label>
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-muted">{progressLabel(state.progress)}</span>
              <span className="tabular-nums text-subtle">
                {percent(state.progress.completed, state.progress.total)}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Episodes watched"
              aria-valuemin={0}
              aria-valuemax={state.progress.total}
              aria-valuenow={state.progress.completed}
              className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2"
            >
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300"
                style={{ width: `${percent(state.progress.completed, state.progress.total)}%` }}
              />
            </div>
          </div>
        </div>
      ) : null}

      {myReview.data ? (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 text-sm">
          {review ? (
            <>
              <span className={review.moderation ? 'text-danger' : 'text-muted'}>
                {review.moderation
                  ? `Moderators ${review.moderation.state === 'removed' ? 'removed' : 'hid'} your review.`
                  : 'You reviewed this.'}
              </span>
              {username ? (
                <Link
                  href={reviewHref(username, review.id)}
                  className="font-medium underline underline-offset-4"
                >
                  {review.moderation ? 'See why' : 'Read your review'}
                </Link>
              ) : null}
              {review.moderation ? null : (
                <button
                  type="button"
                  onClick={() => setReviewing(true)}
                  className="text-muted underline underline-offset-4 hover:text-fg"
                >
                  Edit
                </button>
              )}
            </>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => setReviewing(true)}>
              Write a review
            </Button>
          )}
        </div>
      ) : null}

      <div className="mt-4 min-h-5 text-sm" aria-live="polite">
        {tracked.error ? (
          <p className="text-danger" role="alert">
            {tracked.error}
          </p>
        ) : logged ? (
          <p className="text-success">
            Logged.
            {diaryHref ? (
              <>
                {' '}
                <Link href={diaryHref} className="underline underline-offset-4">
                  Open your diary
                </Link>
              </>
            ) : null}
          </p>
        ) : state.completionCount > 0 ? (
          <p className="text-subtle">
            {completedLabel(state.verb)} {state.completionCount}×
            {state.lastCompletedOn ? ` · last on ${formatCalendarDate(state.lastCompletedOn)}` : ''}
          </p>
        ) : null}
      </div>

      <ReviewEditor
        open={reviewing}
        onClose={() => setReviewing(false)}
        media={media}
        review={review}
        onSaved={(saved) => {
          myReview.commit({ items: [saved], nextCursor: null });
          setReviewing(false);
        }}
      />

      <EntryDialog
        open={logging}
        onClose={() => setLogging(false)}
        title={`Log ${media.title}`}
        subtitle={state.status ? statusLabel(state.status, state.verb) : undefined}
        submitLabel="Save to diary"
        verb={state.verb}
        initial={initialEntry}
        onSubmit={async (values) => {
          const result = await trackingApi.log({
            mediaId: state.mediaId,
            consumedOn: values.consumedOn,
            isRepeat: values.isRepeat,
            rating: values.rating,
            liked: values.liked,
            note: values.note,
          });
          tracked.commit(result.state);
          setLogging(false);
          setLogged(true);
        }}
      />
    </section>
  );
}
