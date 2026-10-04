'use client';

import { COMMENT_BODY_MAX, type Comment, type Page } from '@rewatch/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Portrait } from '@/components/media/artwork';
import { ModerationNotice } from '@/components/moderation/moderation-notice';
import { ReportButton } from '@/components/moderation/report-dialog';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { MentionText } from '@/components/ui/mention-text';
import { Notice } from '@/components/ui/notice';
import { formatDate } from '@/lib/format';
import { fileSrc, profileHref } from '@/lib/media';
import { MODERATED_PLACEHOLDER } from '@/lib/moderation';
import { plural, replyPrefix } from '@/lib/reviews';
import { reviewsApi, type CommentSubject } from './api';
import { LikeButton } from './like-button';
import { NextArrow } from '@/components/ui/icons';
import { CommentsSkeleton } from '@/components/ui/page-skeletons';

interface Viewer {
  id: string;
  username: string;
}

interface Replies {
  items: Comment[];
  nextCursor: string | null;
  open: boolean;
  loading: boolean;
  /** The replies were fetched at least once (the count alone does not say what they are). */
  loaded: boolean;
}

const WORDS = {
  comment: {
    add: 'Add a comment',
    submit: 'Comment',
    edit: 'Edit your comment',
    empty: 'No comments yet.',
    more: 'More comments',
    deleted: 'Delete this comment?',
    deletedText: 'This comment was deleted.',
    label: 'comment',
    join: 'to join the conversation.',
  },
  reply: {
    add: 'Write a reply',
    submit: 'Reply',
    edit: 'Edit your reply',
    empty: 'No replies yet.',
    more: 'More replies',
    deleted: 'Delete this reply?',
    deletedText: 'This reply was deleted.',
    label: 'reply',
    join: 'to join the discussion.',
  },
} as const;

/** A text box with a counter. Used to write, reply and edit. */
function Composer({
  label,
  initial = '',
  submitLabel,
  autoFocus,
  onSubmit,
  onCancel,
}: {
  label: string;
  initial?: string;
  submitLabel: string;
  autoFocus?: boolean;
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [body, setBody] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const element = field.current;
    if (autoFocus && element) {
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    }
  }, [autoFocus]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || body.trim() === '') return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(body);
      setBody('');
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  const left = COMMENT_BODY_MAX - body.length;
  return (
    <form
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void submit(event);
        if (event.key === 'Escape' && onCancel) onCancel();
      }}
      className="flex flex-col gap-2"
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <textarea
        ref={field}
        id={id}
        rows={2}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder={label}
        className="w-full resize-y rounded-lg bg-surface px-3.5 py-2.5 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex items-center justify-between gap-3">
        <span className={`text-xs tabular-nums ${left < 0 ? 'text-danger' : 'text-subtle'}`}>
          {left.toLocaleString('en')}
        </span>
        <div className="flex gap-2">
          {onCancel ? (
            <Button variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
          <Button type="submit" size="sm" disabled={pending || left < 0 || body.trim() === ''}>
            {pending ? 'Saving…' : submitLabel}
          </Button>
        </div>
      </div>
    </form>
  );
}

const linkButton = 'text-sm text-muted hover:text-fg';

/** Who a reply box is open for, and which top-level comment the reply goes under. */
interface ReplyTarget {
  forId: string;
  parentId: string;
  prefix: string;
}

/**
 * Comments under a review or a list: top-level comments oldest first, replies
 * one level deep (loaded when opened), likes, edit and delete. Whoever owns the
 * review or list can delete any comment under it.
 */
export function CommentThread({
  subject,
  initial,
  viewer,
  ownerId,
  onCountChange,
  closed = null,
  reveal = false,
}: {
  subject: CommentSubject;
  initial: Page<Comment>;
  viewer: Viewer | null;
  /** The owner of the review or list the thread is under; none for a discussion (its author does not moderate it). */
  ownerId: string | null;
  /** The comment count of what the thread is under moved by this much. */
  onCountChange?: (delta: number) => void;
  /** Why nobody can write here (a closed discussion); the writing boxes give way to this. */
  closed?: string | null;
  /** The viewer chose to read a discussion's spoilers: every page of the thread asks for them. */
  reveal?: boolean;
}) {
  const words = WORDS[subject.kind === 'discussion' ? 'reply' : 'comment'];
  const pathname = usePathname();
  const [top, setTop] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [replies, setReplies] = useState<Record<string, Replies>>({});
  const [replyingTo, setReplyingTo] = useState<ReplyTarget | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Applies a change to one comment wherever it is shown. */
  function patch(id: string, change: (comment: Comment) => Comment) {
    setTop((items) => items.map((item) => (item.id === id ? change(item) : item)));
    setReplies((all) =>
      Object.fromEntries(
        Object.entries(all).map(([parent, state]) => [
          parent,
          { ...state, items: state.items.map((item) => (item.id === id ? change(item) : item)) },
        ]),
      ),
    );
  }

  const withoutDuplicates = (have: Comment[], more: Comment[]) => [
    ...have,
    ...more.filter((item) => !have.some((existing) => existing.id === item.id)),
  ];

  async function loadMore() {
    setLoadingMore(true);
    setError(null);
    try {
      const page = await reviewsApi.comments(subject, cursor, reveal);
      setTop((items) => withoutDuplicates(items, page.items));
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoadingMore(false);
    }
  }

  /** Opens a comment's replies: the first page, or (with `more`) the next one. */
  async function showReplies(parent: Comment, more = false) {
    const state = replies[parent.id];
    setReplies((all) => ({
      ...all,
      [parent.id]: {
        items: more ? (state?.items ?? []) : [],
        nextCursor: state?.nextCursor ?? null,
        loaded: state?.loaded ?? false,
        open: true,
        loading: true,
      },
    }));
    setError(null);
    try {
      const page = await reviewsApi.replies(
        parent.id,
        more ? (state?.nextCursor ?? null) : null,
        reveal,
      );
      setReplies((all) => ({
        ...all,
        [parent.id]: {
          items: more ? withoutDuplicates(all[parent.id]?.items ?? [], page.items) : page.items,
          nextCursor: page.nextCursor,
          open: true,
          loading: false,
          loaded: true,
        },
      }));
    } catch (failure) {
      setError(errorMessage(failure));
      setReplies((all) => {
        const current = all[parent.id];
        return current ? { ...all, [parent.id]: { ...current, loading: false } } : all;
      });
    }
  }

  function hideReplies(parentId: string) {
    setReplies((all) =>
      all[parentId] ? { ...all, [parentId]: { ...all[parentId], open: false } } : all,
    );
  }

  async function addTop(body: string) {
    const created = await reviewsApi.addComment(subject, { body });
    setTop((items) => withoutDuplicates(items, [created]));
    onCountChange?.(1);
  }

  async function addReply(parentId: string, body: string) {
    const created = await reviewsApi.addComment(subject, { body, parentId });
    const parent = top.find((item) => item.id === parentId);
    const state = replies[parentId];
    if (parent && parent.replyCount > 0 && (!state?.loaded || state.nextCursor)) {
      // Earlier replies are not on screen yet: load them all, new one included.
      await showReplies(parent);
    } else {
      setReplies((all) => {
        const have = all[parentId] ?? {
          items: [],
          nextCursor: null,
          loaded: true,
          open: true,
          loading: false,
        };
        return {
          ...all,
          [parentId]: { ...have, items: withoutDuplicates(have.items, [created]), open: true },
        };
      });
    }
    patch(parentId, (item) => ({ ...item, replyCount: item.replyCount + 1 }));
    setReplyingTo(null);
    onCountChange?.(1);
  }

  async function saveEdit(comment: Comment, body: string) {
    const saved = await reviewsApi.editComment(comment.id, body);
    patch(comment.id, () => saved);
    setEditing(null);
  }

  async function remove(comment: Comment) {
    if (!window.confirm(words.deleted)) return;
    setError(null);
    try {
      await reviewsApi.removeComment(comment.id);
    } catch (failure) {
      setError(errorMessage(failure));
      return;
    }
    // A comment moderators acted on was already out of the count.
    if (!comment.moderation) onCountChange?.(-1);
    if (comment.parentId !== null) {
      const parentId = comment.parentId;
      setReplies((all) => {
        const state = all[parentId];
        return state
          ? {
              ...all,
              [parentId]: { ...state, items: state.items.filter((i) => i.id !== comment.id) },
            }
          : all;
      });
      const parent = top.find((item) => item.id === parentId);
      const left = Math.max((parent?.replyCount ?? 1) - 1, 0);
      // A deleted comment only stays on screen while replies hang under it.
      if (parent?.deleted && left === 0) setTop((items) => items.filter((i) => i.id !== parentId));
      else patch(parentId, (item) => ({ ...item, replyCount: left }));
    } else if (comment.replyCount > 0) {
      patch(comment.id, (item) => ({
        ...item,
        deleted: true,
        body: null,
        author: null,
        likeCount: 0,
      }));
    } else {
      setTop((items) => items.filter((i) => i.id !== comment.id));
    }
  }

  /** "View 3 replies" / "Hide replies" under a top-level comment, whatever shows in its place. */
  function repliesToggle(comment: Comment) {
    if (comment.parentId !== null || comment.replyCount === 0) return null;
    const state = replies[comment.id];
    return (
      <div className="mt-2">
        {state?.open ? (
          <button type="button" className={linkButton} onClick={() => hideReplies(comment.id)}>
            Hide replies
          </button>
        ) : (
          <button type="button" className={linkButton} onClick={() => void showReplies(comment)}>
            View {plural(comment.replyCount, 'reply', 'replies')}
          </button>
        )}
      </div>
    );
  }

  // These are plain render functions, not components: a component declared here
  // would be a new type on every render and lose the text being typed.
  function renderComment(comment: Comment) {
    if (comment.deleted || !comment.author) {
      // Others see a moderated comment as a placeholder, so the replies under it keep their place.
      return (
        <div>
          <p className="py-1 text-sm italic text-subtle">
            {comment.moderation && !comment.deleted ? MODERATED_PLACEHOLDER : words.deletedText}
          </p>
          {repliesToggle(comment)}
        </div>
      );
    }
    const author = comment.author;
    const own = viewer !== null && author.id === viewer.id;
    const canDelete = own || (ownerId !== null && viewer?.id === ownerId);
    // Only its author reads a moderated comment, with the notice: no likes, replies or edits, just delete.
    const moderated = comment.moderation !== null;
    const reply = comment.parentId !== null;
    const name = author.displayName ?? author.username;
    return (
      <div id={`comment-${comment.id}`} className="flex scroll-mt-24 gap-3">
        <Link
          href={profileHref(author.username)}
          aria-label={`@${author.username}`}
          className="shrink-0"
        >
          <Portrait seed={author.id} name={name} src={fileSrc(author.avatarUrl)} size="sm" />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <Link href={profileHref(author.username)} className="font-medium hover:text-accent">
              {name}
            </Link>
            <span className="ml-2 text-subtle">{formatDate(comment.createdAt)}</span>
            {comment.editedAt ? <span className="ml-2 text-subtle">edited</span> : null}
          </p>
          {comment.moderation ? (
            <div className="mt-2">
              <ModerationNotice notice={comment.moderation} noun={words.label} />
            </div>
          ) : null}
          {editing === comment.id && !moderated ? (
            <div className="mt-2">
              <Composer
                label={words.edit}
                initial={comment.body ?? ''}
                submitLabel="Save"
                autoFocus
                onSubmit={(body) => saveEdit(comment, body)}
                onCancel={() => setEditing(null)}
              />
            </div>
          ) : comment.body !== null ? (
            <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed">
              <MentionText text={comment.body} />
            </p>
          ) : null}
          <div className="-ml-2.5 mt-1 flex flex-wrap items-center gap-x-1 text-muted">
            {moderated ? null : (
              <LikeButton
                liked={comment.likedByMe}
                count={comment.likeCount}
                signedIn={viewer !== null}
                own={own}
                noun={words.label}
                like={() => reviewsApi.likeComment(comment.id)}
                unlike={() => reviewsApi.unlikeComment(comment.id)}
              />
            )}
            {moderated || closed ? null : viewer ? (
              <button
                type="button"
                className={`${linkButton} px-2`}
                onClick={() =>
                  setReplyingTo({
                    forId: comment.id,
                    parentId: comment.parentId ?? comment.id,
                    prefix: reply && !own ? replyPrefix(author.username) : '',
                  })
                }
              >
                Reply
              </button>
            ) : (
              <Link
                href={`/login?next=${encodeURIComponent(pathname)}`}
                className={`${linkButton} px-2`}
              >
                Log in to reply
              </Link>
            )}
            {own && editing !== comment.id && !moderated ? (
              <button
                type="button"
                className={`${linkButton} px-2`}
                onClick={() => setEditing(comment.id)}
              >
                Edit
              </button>
            ) : null}
            {canDelete ? (
              <button
                type="button"
                className={`${linkButton} px-2 hover:text-danger`}
                onClick={() => void remove(comment)}
              >
                Delete
              </button>
            ) : null}
            {own || moderated ? null : (
              <ReportButton
                entityType="comment"
                entityId={comment.id}
                signedIn={viewer !== null}
                label="Report"
              />
            )}
          </div>

          {replyingTo?.forId === comment.id ? (
            <div className="mt-2">
              <Composer
                label={`Reply to ${name}`}
                initial={replyingTo.prefix}
                submitLabel="Reply"
                autoFocus
                onSubmit={(body) => addReply(replyingTo.parentId, body)}
                onCancel={() => setReplyingTo(null)}
              />
            </div>
          ) : null}

          {repliesToggle(comment)}
        </div>
      </div>
    );
  }

  function renderReplies(parent: Comment) {
    const state = replies[parent.id];
    if (!state?.open) return null;
    return (
      <ul className="mt-4 space-y-4 border-l border-line pl-4 sm:ml-12">
        {state.items.map((reply) => (
          <li key={reply.id}>{renderComment(reply)}</li>
        ))}
        {state.loading ? (
          <li>
            <CommentsSkeleton rows={1} />
          </li>
        ) : null}
        {state.nextCursor && !state.loading ? (
          <li>
            <button
              type="button"
              className={linkButton}
              onClick={() => void showReplies(parent, true)}
            >
              More replies
            </button>
          </li>
        ) : null}
      </ul>
    );
  }

  return (
    <section
      id="comments"
      aria-label={subject.kind === 'discussion' ? 'Replies' : 'Comments'}
      className="scroll-mt-24"
    >
      {closed ? (
        <p className="rounded-xl px-5 py-4 text-sm text-muted ring-1 ring-inset ring-line">
          {closed}
        </p>
      ) : viewer ? (
        <Composer label={words.add} submitLabel={words.submit} onSubmit={addTop} />
      ) : (
        <p className="rounded-xl px-5 py-4 text-sm text-muted ring-1 ring-inset ring-line">
          <Link
            href={`/login?next=${encodeURIComponent(pathname)}`}
            className="font-medium text-accent underline underline-offset-4"
          >
            Log in
          </Link>{' '}
          {words.join}
        </p>
      )}
      {error ? (
        <Notice tone="danger" className="mt-4">
          {error}
        </Notice>
      ) : null}
      {top.length === 0 ? (
        <p className="mt-6 text-sm text-subtle">{words.empty}</p>
      ) : (
        <ul className="mt-6 space-y-6">
          {top.map((comment) => (
            <li key={comment.id}>
              {renderComment(comment)}
              {renderReplies(comment)}
            </li>
          ))}
        </ul>
      )}
      {cursor ? (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={loadingMore}
          className="mt-6 text-sm font-medium text-muted hover:text-fg disabled:opacity-60"
        >
          {loadingMore ? (
            'Loading…'
          ) : (
            <>
              {words.more} <NextArrow />
            </>
          )}
        </button>
      ) : null}
    </section>
  );
}
