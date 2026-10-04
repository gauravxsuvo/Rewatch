'use client';

import { DIARY_NOTE_MAX } from '@rewatch/contracts';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { CloseIcon, HeartIcon } from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { ApiError } from '@/lib/api/errors';
import { describeError, toFieldErrors, type FieldErrors } from '@/lib/forms';
import { localDate } from '@/lib/tracking';
import { RatingInput } from './stars';

export interface EntryValues {
  consumedOn: string;
  isRepeat: boolean;
  rating: number | null;
  liked: boolean;
  note: string;
}

const EARLIEST = '1900-01-01';

/** The latest date the API accepts: tomorrow, because "today" starts earlier in some time zones. */
function latestDate(): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return localDate(tomorrow);
}

/**
 * A modal sheet for a diary entry: when, rewatch, rating, like, note. Used to
 * log something new and to edit an entry. It opens on the rating, so the fast
 * path is: open, press 4, press Enter. Esc closes; Ctrl/⌘+Enter saves from anywhere.
 */
export function EntryDialog({
  open,
  onClose,
  title,
  subtitle,
  submitLabel,
  initial,
  verb,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  submitLabel: string;
  initial: EntryValues;
  verb: 'watch' | 'listen';
  /** Saves the entry; throw an `ApiError` to show its message on the sheet. */
  onSubmit: (values: EntryValues) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const initialValues = useRef(initial);
  useEffect(() => {
    initialValues.current = initial; // before the effect below, which reads it when opening
  });
  const titleId = useId();
  const [values, setValues] = useState(initial);
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setValues(initialValues.current);
      setFieldErrors({});
      setFormError(null);
      element.showModal();
      // Open on the rating: "L", "4", Enter logs a four-star watch.
      element.querySelector<HTMLElement>('[role="slider"]')?.focus();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);

  const set = <K extends keyof EntryValues>(key: K, value: EntryValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (pending) return;
    setPending(true);
    setFieldErrors({});
    setFormError(null);
    try {
      await onSubmit(values);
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

  const noteLeft = DIARY_NOTE_MAX - values.note.length;
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose(); // the backdrop
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-surface p-0 text-fg shadow-2xl ring-1 ring-line backdrop:bg-black/55"
    >
      <form
        ref={form}
        onSubmit={submit}
        onKeyDown={onKeyDown}
        className="flex flex-col gap-5 p-5 sm:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-2xl leading-tight">
              {title}
            </h2>
            {subtitle ? <p className="mt-1 truncate text-sm text-muted">{subtitle}</p> : null}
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

        <div className="flex flex-wrap items-center justify-between gap-4">
          <RatingInput
            value={values.rating}
            onChange={(rating) => set('rating', rating)}
            onEnter={() => void submit()}
          />
          <button
            type="button"
            aria-pressed={values.liked}
            onClick={() => set('liked', !values.liked)}
            className={`inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-sm font-medium ring-1 ring-inset transition-colors ${
              values.liked
                ? 'bg-accent/10 text-accent ring-accent/40'
                : 'text-muted ring-line hover:text-fg hover:ring-line-strong'
            }`}
          >
            <HeartIcon filled={values.liked} className="size-4" />
            Like
          </button>
        </div>

        <Field
          label={verb === 'listen' ? 'Listened on' : 'Watched on'}
          type="date"
          required
          min={EARLIEST}
          max={latestDate()}
          value={values.consumedOn}
          onChange={(event) => set('consumedOn', event.target.value)}
          error={fieldErrors.consumedOn}
        />

        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={values.isRepeat}
            onChange={(event) => set('isRepeat', event.target.checked)}
            className="size-4 accent-[var(--accent)]"
          />
          {verb === 'listen' ? 'I’ve listened to this before' : 'I’ve watched this before'}
        </label>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`${titleId}-note`}
            className="flex items-baseline justify-between text-sm font-medium"
          >
            <span>Note</span>
            <span
              className={`text-xs tabular-nums ${noteLeft < 0 ? 'text-danger' : 'text-subtle'}`}
            >
              {noteLeft}
            </span>
          </label>
          <textarea
            id={`${titleId}-note`}
            rows={3}
            value={values.note}
            onChange={(event) => set('note', event.target.value)}
            placeholder="Anything to remember about it"
            aria-invalid={fieldErrors.note ? true : undefined}
            className="w-full resize-y rounded-lg bg-surface px-3.5 py-2.5 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          {fieldErrors.note ? <p className="text-sm text-danger">{fieldErrors.note}</p> : null}
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="hidden text-xs text-subtle sm:block">Ctrl + Enter to save</p>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || noteLeft < 0}>
              {pending ? 'Saving…' : submitLabel}
            </Button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
