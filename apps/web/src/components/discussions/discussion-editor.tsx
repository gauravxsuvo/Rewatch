'use client';

import {
  DISCUSSION_BODY_MAX,
  DISCUSSION_TITLE_MAX,
  type Discussion,
  type MediaKind,
} from '@rewatch/contracts';
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { SpoilerScopePicker } from '@/components/reviews/spoiler-scope';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Notice } from '@/components/ui/notice';
import { ApiError } from '@/lib/api/errors';
import { describeError, toFieldErrors, type FieldErrors } from '@/lib/forms';
import { discussionsApi } from './api';

/** What a new discussion is about: a work (which can carry spoilers) or a person. */
export type Starting =
  | { kind: 'media'; mediaId: string; mediaKind: MediaKind; title: string }
  | { kind: 'person'; personId: string; title: string };

const INPUT =
  'w-full rounded-lg bg-surface px-3.5 py-2.5 ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';

function EditorForm({
  about,
  discussion,
  onSaved,
  onClose,
}: {
  about: Starting;
  /** The discussion being edited; null to start a new one. */
  discussion: Discussion | null;
  onSaved: (saved: Discussion) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(discussion?.title ?? '');
  const [body, setBody] = useState(discussion?.body ?? '');
  const [spoilers, setSpoilers] = useState(discussion?.containsSpoilers ?? false);
  const [through, setThrough] = useState<string | null>(discussion?.spoilerThrough?.id ?? null);
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (pending) return;
    setPending(true);
    setFieldErrors({});
    setFormError(null);
    try {
      const scope = spoilers ? through : null;
      const saved = discussion
        ? await discussionsApi.update(discussion.id, {
            title,
            body,
            ...(about.kind === 'media'
              ? { containsSpoilers: spoilers, spoilerThroughMediaId: scope }
              : {}),
          })
        : await discussionsApi.create({
            ...(about.kind === 'media' ? { mediaId: about.mediaId } : { personId: about.personId }),
            title,
            body,
            ...(about.kind === 'media'
              ? { containsSpoilers: spoilers, spoilerThroughMediaId: scope }
              : {}),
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

  const titleLeft = DISCUSSION_TITLE_MAX - title.length;
  const bodyLeft = DISCUSSION_BODY_MAX - body.length;
  const scoped =
    about.kind === 'media' && (about.mediaKind === 'series' || about.mediaKind === 'season');
  return (
    <form onSubmit={submit} onKeyDown={onKeyDown} className="flex flex-col gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${id}-title`}
          className="flex items-baseline justify-between text-sm font-medium"
        >
          <span>Title</span>
          <span className={`text-xs tabular-nums ${titleLeft < 0 ? 'text-danger' : 'text-subtle'}`}>
            {titleLeft}
          </span>
        </label>
        <input
          id={`${id}-title`}
          data-autofocus
          required
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="What do you want to talk about?"
          aria-invalid={fieldErrors.title ? true : undefined}
          className={`${INPUT} h-11 text-[15px]`}
        />
        {fieldErrors.title ? <p className="text-sm text-danger">{fieldErrors.title}</p> : null}
        {about.kind === 'media' ? (
          <p className="text-xs text-subtle">
            Keep the title free of spoilers: it is shown to everyone.
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${id}-body`}
          className="flex items-baseline justify-between text-sm font-medium"
        >
          <span>
            More detail <span className="font-normal text-subtle">(optional)</span>
          </span>
          <span className={`text-xs tabular-nums ${bodyLeft < 0 ? 'text-danger' : 'text-subtle'}`}>
            {bodyLeft.toLocaleString('en')}
          </span>
        </label>
        <textarea
          id={`${id}-body`}
          rows={8}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          aria-invalid={fieldErrors.body ? true : undefined}
          className={`${INPUT} resize-y text-[15px] leading-relaxed`}
        />
        {fieldErrors.body ? <p className="text-sm text-danger">{fieldErrors.body}</p> : null}
      </div>

      {about.kind === 'media' ? (
        <div className="flex flex-col gap-3">
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={spoilers}
              onChange={(event) => {
                setSpoilers(event.target.checked);
                if (!event.target.checked) setThrough(null);
              }}
              className="size-4 accent-[var(--accent)]"
            />
            This discussion contains spoilers
          </label>
          {spoilers ? (
            <>
              <p className="-mt-1 text-sm text-muted">
                People who haven’t got that far will see a shield instead of the text and the
                replies.
              </p>
              {scoped ? (
                <SpoilerScopePicker
                  media={{ id: about.mediaId, kind: about.mediaKind }}
                  initial={discussion?.spoilerThrough ?? null}
                  onChange={setThrough}
                />
              ) : null}
              {fieldErrors.spoilerThroughMediaId ? (
                <p className="text-sm text-danger">{fieldErrors.spoilerThroughMediaId}</p>
              ) : null}
              {fieldErrors.containsSpoilers ? (
                <p className="text-sm text-danger">{fieldErrors.containsSpoilers}</p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <p className="hidden text-xs text-subtle sm:block">Ctrl + Enter to post</p>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending || title.trim() === '' || titleLeft < 0 || bodyLeft < 0}
          >
            {pending ? 'Saving…' : discussion ? 'Save changes' : 'Start discussion'}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** A modal sheet for starting a discussion about a work or a person, or editing one of yours. */
export function DiscussionEditor({
  open,
  onClose,
  about,
  discussion,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  about: Starting;
  discussion: Discussion | null;
  onSaved: (saved: Discussion) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={discussion ? 'Edit your discussion' : 'Start a discussion'}
      subtitle={about.title}
    >
      <EditorForm about={about} discussion={discussion} onSaved={onSaved} onClose={onClose} />
    </Modal>
  );
}
