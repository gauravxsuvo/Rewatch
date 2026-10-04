'use client';

import { REVIEW_BODY_MAX, type MediaKind, type Review } from '@rewatch/contracts';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { RatingInput } from '@/components/tracking/stars';
import { trackingApi, useTracked } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { CloseIcon } from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { ApiError } from '@/lib/api/errors';
import { describeError, toFieldErrors, type FieldErrors } from '@/lib/forms';
import type { MediaState } from '@rewatch/contracts';
import { reviewsApi } from './api';
import { SpoilerScopePicker } from './spoiler-scope';

interface Values {
  body: string;
  containsSpoilers: boolean;
  through: string | null;
}

const fromReview = (review: Review | null): Values => ({
  body: review?.body ?? '',
  containsSpoilers: review?.containsSpoilers ?? false,
  through: review?.spoilerThrough?.id ?? null,
});

/**
 * A modal sheet for writing or editing a review: your rating (changed right
 * here, and saved with the review), the text, and whether it spoils the work —
 * for a series, how far. Esc closes; Ctrl/⌘+Enter saves.
 */
export function ReviewEditor({
  open,
  onClose,
  media,
  review,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  media: { id: string; kind: MediaKind; title: string };
  /** The review being edited; null to write a new one. */
  review: Review | null;
  onSaved: (review: Review) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const initialValues = useRef(fromReview(review));
  useEffect(() => {
    initialValues.current = fromReview(review); // before the effect below, which reads it when opening
  });
  const titleId = useId();
  const [values, setValues] = useState(() => fromReview(review));
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Your rating is shown and changed here; it is loaded while the sheet is open.
  const tracked = useTracked<MediaState>(open ? () => trackingApi.state(media.id) : null);
  const rate = (rating: number | null) =>
    tracked.change(
      (current) => ({ ...current, rating }),
      () => trackingApi.setState(media.id, { rating }),
      (result) => result,
    );

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setValues(initialValues.current);
      setFieldErrors({});
      setFormError(null);
      element.showModal();
      text.current?.focus();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);

  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (pending) return;
    setPending(true);
    setFieldErrors({});
    setFormError(null);
    try {
      const through = values.containsSpoilers ? values.through : null;
      const saved = review
        ? await reviewsApi.update(review.id, {
            body: values.body,
            containsSpoilers: values.containsSpoilers,
            spoilerThroughMediaId: through,
          })
        : await reviewsApi.create({
            mediaId: media.id,
            body: values.body,
            containsSpoilers: values.containsSpoilers,
            spoilerThroughMediaId: through,
          });
      onSaved(saved);
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = toFieldErrors(error.fieldErrors);
        if (Object.keys(fields).length > 0) setFieldErrors(fields);
        else setFormError(describeError(error));
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    } finally {
      setPending(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    }
  }

  const left = REVIEW_BODY_MAX - values.body.length;
  const scoped = media.kind === 'series' || media.kind === 'season';
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose(); // the backdrop
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-2xl rounded-2xl bg-surface p-0 text-fg shadow-2xl ring-1 ring-line backdrop:bg-black/55"
    >
      <form onSubmit={submit} onKeyDown={onKeyDown} className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-2xl leading-tight">
              {review ? 'Edit your review' : 'Write a review'}
            </h2>
            <p className="mt-1 truncate text-sm text-muted">{media.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 -mt-1 grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
          >
            <CloseIcon className="size-5" />
          </button>
        </div>

        {formError ? <Notice tone="danger">{formError}</Notice> : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          {tracked.data ? (
            <RatingInput value={tracked.data.rating} onChange={(rating) => void rate(rating)} />
          ) : (
            <div className="h-9 w-40 animate-pulse rounded-full bg-surface-2" />
          )}
          <p className="text-xs text-subtle">The rating shown with your review is saved with it.</p>
        </div>
        {tracked.error ? <Notice tone="danger">{tracked.error}</Notice> : null}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`${titleId}-body`}
            className="flex items-baseline justify-between text-sm font-medium"
          >
            <span>Your review</span>
            <span className={`text-xs tabular-nums ${left < 0 ? 'text-danger' : 'text-subtle'}`}>
              {left.toLocaleString('en')}
            </span>
          </label>
          <textarea
            ref={text}
            id={`${titleId}-body`}
            rows={10}
            required
            value={values.body}
            onChange={(event) => set('body', event.target.value)}
            placeholder="What did you think?"
            aria-invalid={fieldErrors.body ? true : undefined}
            className="w-full resize-y rounded-lg bg-surface px-3.5 py-2.5 text-[15px] leading-relaxed ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          {fieldErrors.body ? <p className="text-sm text-danger">{fieldErrors.body}</p> : null}
        </div>

        <div className="flex flex-col gap-3">
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={values.containsSpoilers}
              onChange={(event) => {
                set('containsSpoilers', event.target.checked);
                if (!event.target.checked) set('through', null);
              }}
              className="size-4 accent-[var(--accent)]"
            />
            This review contains spoilers
          </label>
          {values.containsSpoilers ? (
            <>
              <p className="-mt-1 text-sm text-muted">
                People who haven’t got that far will see a shield instead of the text.
              </p>
              {scoped ? (
                <SpoilerScopePicker
                  media={media}
                  initial={review?.spoilerThrough ?? null}
                  onChange={(through) => set('through', through)}
                />
              ) : null}
              {fieldErrors.spoilerThroughMediaId ? (
                <p className="text-sm text-danger">{fieldErrors.spoilerThroughMediaId}</p>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="hidden text-xs text-subtle sm:block">Ctrl + Enter to save</p>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || left < 0 || values.body.trim() === ''}>
              {pending ? 'Saving…' : review ? 'Save changes' : 'Publish review'}
            </Button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
