'use client';

import {
  LIST_DESCRIPTION_MAX,
  LIST_TITLE_MAX,
  LIST_VISIBILITIES,
  ListErrorCode,
  type List,
} from '@rewatch/contracts';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Notice } from '@/components/ui/notice';
import { ApiError } from '@/lib/api/errors';
import { describeError, toFieldErrors, type FieldErrors } from '@/lib/forms';
import { VISIBILITY_LABEL, type ListVisibility } from '@/lib/lists';
import { listsApi } from './api';

/**
 * Create a list, or edit one's details (title, description, who can see it,
 * ranked or not). Editing sends the version it was opened on, so a change made
 * somewhere else in the meantime is reported instead of overwritten.
 */
export function ListEditor({
  open,
  onClose,
  list,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** The list being edited; null to create one. */
  list: List | null;
  onSaved: (list: List) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={list ? 'Edit list' : 'New list'}
      subtitle={list?.title}
    >
      <ListForm list={list} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}

function ListForm({
  list,
  onClose,
  onSaved,
}: {
  list: List | null;
  onClose: () => void;
  onSaved: (list: List) => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(list?.title ?? '');
  const [description, setDescription] = useState(list?.description ?? '');
  const [visibility, setVisibility] = useState<ListVisibility>(list?.visibility ?? 'public');
  const [isRanked, setIsRanked] = useState(list?.isRanked ?? false);
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  /** The list's version now, when it changed since this form was opened. */
  const [conflict, setConflict] = useState<number | null>(null);
  const touched = useRef(false);

  // A new list starts with the visibility the person chose as their default.
  useEffect(() => {
    if (list) return;
    let cancelled = false;
    listsApi
      .settings()
      .then((settings) => {
        if (!cancelled && !touched.current) setVisibility(settings.defaultListVisibility);
      })
      .catch(() => undefined); // the form still works with "public"
    return () => {
      cancelled = true;
    };
  }, [list]);

  /** Saves; `version` is the one the edit is based on (the form's own, or the one the person chose to overwrite). */
  async function save(version: number | undefined) {
    if (pending) return;
    setPending(true);
    setFieldErrors({});
    setFormError(null);
    setConflict(null);
    try {
      const saved = list
        ? await listsApi.update(list.id, { title, description, visibility, isRanked, version })
        : await listsApi.create({ title, description, visibility, isRanked });
      onSaved(saved);
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = toFieldErrors(error.fieldErrors);
        if (error.is(ListErrorCode.VersionConflict)) {
          setConflict(Number(error.details?.currentVersion) || 0);
        } else if (Object.keys(fields).length > 0) setFieldErrors(fields);
        else setFormError(describeError(error));
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    } finally {
      setPending(false);
    }
  }

  const left = LIST_DESCRIPTION_MAX - description.length;
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void save(list?.version);
      }}
      className="flex flex-col gap-5"
    >
      {conflict !== null ? (
        <Notice tone="danger">
          <p>This list was changed somewhere else since you opened it.</p>
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              onClick={() => void save(conflict || undefined)}
              className="font-medium underline underline-offset-4"
            >
              Save my changes anyway
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="underline underline-offset-4"
            >
              Reload to see the latest
            </button>
          </p>
        </Notice>
      ) : null}
      {formError ? <Notice tone="danger">{formError}</Notice> : null}

      <Field
        label="Title"
        data-autofocus
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        maxLength={LIST_TITLE_MAX}
        required
        placeholder="Films that made me cry"
        error={fieldErrors.title}
      />

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${id}-description`}
          className="flex items-baseline justify-between text-sm font-medium"
        >
          <span>Description</span>
          <span className={`text-xs tabular-nums ${left < 0 ? 'text-danger' : 'text-subtle'}`}>
            {left.toLocaleString('en')}
          </span>
        </label>
        <textarea
          id={`${id}-description`}
          rows={4}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="What ties these together? (optional)"
          aria-invalid={fieldErrors.description ? true : undefined}
          className="w-full resize-y rounded-lg bg-surface px-3.5 py-2.5 text-[15px] leading-relaxed ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        {fieldErrors.description ? (
          <p className="text-sm text-danger">{fieldErrors.description}</p>
        ) : null}
      </div>

      <fieldset className="flex flex-col gap-2.5">
        <legend className="mb-1 text-sm font-medium">Who can see it</legend>
        {LIST_VISIBILITIES.map((value) => (
          <label key={value} className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="radio"
              name={`${id}-visibility`}
              value={value}
              checked={visibility === value}
              onChange={() => {
                touched.current = true;
                setVisibility(value);
              }}
              className="mt-0.5 size-4 accent-[var(--accent)]"
            />
            <span>
              <span className="font-medium">{VISIBILITY_LABEL[value].label}</span>
              <span className="block text-muted">{VISIBILITY_LABEL[value].hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={isRanked}
          onChange={(event) => setIsRanked(event.target.checked)}
          className="mt-0.5 size-4 accent-[var(--accent)]"
        />
        <span>
          <span className="font-medium">Ranked</span>
          <span className="block text-muted">Show the numbers 1, 2, 3… beside each item.</span>
        </span>
      </label>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={pending || conflict !== null || title.trim() === '' || left < 0}
        >
          {pending ? 'Saving…' : list ? 'Save changes' : 'Create list'}
        </Button>
      </div>
    </form>
  );
}
