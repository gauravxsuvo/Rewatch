'use client';

import type { Comment, Discussion, Page } from '@rewatch/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Portrait } from '@/components/media/artwork';
import { ModerationNotice } from '@/components/moderation/moderation-notice';
import { ReportButton } from '@/components/moderation/report-dialog';
import { CommentThread } from '@/components/reviews/comment-thread';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { CommentIcon, EyeOffIcon } from '@/components/ui/icons';
import { MentionText } from '@/components/ui/mention-text';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import {
  aboutHref,
  aboutName,
  badgesOf,
  repliesLabel,
  replyBlocked,
  shieldNotice,
} from '@/lib/discussions';
import { formatDate } from '@/lib/format';
import { fileSrc, profileHref } from '@/lib/media';
import { spoilerScope } from '@/lib/reviews';
import { reviewsApi } from '@/components/reviews/api';
import { discussionsApi } from './api';
import { DiscussionEditor, type Starting } from './discussion-editor';
import { VoteButton } from './vote-button';
import { CommentsSkeleton } from '@/components/ui/page-skeletons';

const BADGE =
  'rounded-full bg-surface-2 px-2.5 py-0.5 text-xs text-muted ring-1 ring-inset ring-line';
const ACTION =
  'inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-60';

/** What the editor needs to know about what a discussion is about. */
function startingOf(discussion: Discussion): Starting {
  return discussion.subject.kind === 'media'
    ? {
        kind: 'media',
        mediaId: discussion.subject.media.id,
        mediaKind: discussion.subject.media.kind,
        title: discussion.subject.media.title,
      }
    : {
        kind: 'person',
        personId: discussion.subject.person.id,
        title: discussion.subject.person.name,
      };
}

/**
 * A discussion's own page: what it is about, the starter's text behind the spoiler shield, the
 * vote, the tools its author and moderators have, and the replies under it. Replies stay behind
 * the same shield as the text: they talk about it.
 */
export function DiscussionView({
  discussion: initial,
  replies: initialReplies,
  viewer,
}: {
  discussion: Discussion;
  /** Null while the discussion is shielded (or moderated): the replies are fetched once it is shown. */
  replies: Page<Comment> | null;
  viewer: { id: string; username: string } | null;
}) {
  const router = useRouter();
  const [discussion, setDiscussion] = useState(initial);
  const [count, setCount] = useState(initial.replyCount);
  const [thread, setThread] = useState(initialReplies);
  const [revealed, setRevealed] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { permissions, subject, author } = discussion;
  const own = viewer !== null && viewer.id === author.id;
  const name = author.displayName ?? author.username;
  const moderated = discussion.moderation !== null;

  /** A newer copy from the API; a text the reader asked to see stays shown. */
  function adopt(next: Discussion) {
    setDiscussion(revealed ? { ...next, body: discussion.body, shielded: false } : next);
  }

  async function reveal() {
    setRevealing(true);
    setError(null);
    try {
      const shown = await discussionsApi.reveal(discussion.id);
      setDiscussion(shown);
      setRevealed(true);
      if (!thread)
        setThread(await reviewsApi.comments({ kind: 'discussion', id: discussion.id }, null, true));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setRevealing(false);
    }
  }

  async function run(action: () => Promise<Discussion>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      adopt(await action());
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm('Delete this discussion? Its replies will go with it.')) return;
    setBusy(true);
    setError(null);
    try {
      await discussionsApi.remove(discussion.id);
      router.push(aboutHref(subject));
      router.refresh();
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  const blocked = replyBlocked({
    signedIn: viewer !== null,
    locked: discussion.locked,
    lockedByStaff: discussion.lockedByStaff,
    moderated,
  });
  const badges = badgesOf(discussion);
  const showReplies = !moderated && (!discussion.shielded || revealed);

  return (
    <div>
      <p className="text-sm text-muted">
        Discussion about{' '}
        <Link href={aboutHref(subject)} className="font-medium text-fg hover:text-accent">
          {aboutName(subject)}
        </Link>
      </p>
      <h1 className="mt-2 font-display text-3xl leading-tight sm:text-4xl">{discussion.title}</h1>

      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link href={profileHref(author.username)} aria-label={`@${author.username}`}>
          <Portrait seed={author.id} name={name} src={fileSrc(author.avatarUrl)} size="sm" />
        </Link>
        <p className="text-sm">
          <Link href={profileHref(author.username)} className="font-medium hover:text-accent">
            {name}
          </Link>
          {own ? (
            <span className="ml-2 rounded-full bg-accent/10 px-2 py-0.5 text-xs text-accent">
              You
            </span>
          ) : null}
          <span className="ml-2 text-subtle">{formatDate(discussion.createdAt)}</span>
          {discussion.editedAt ? <span className="ml-2 text-subtle">edited</span> : null}
        </p>
        {badges.map((badge) => (
          <span
            key={badge}
            className={cn(BADGE, badge === 'Pinned' && 'text-accent ring-accent/40')}
          >
            {badge === 'Closed' && discussion.lockedByStaff ? 'Closed by moderators' : badge}
          </span>
        ))}
      </div>

      {error ? (
        <Notice tone="danger" className="mt-4">
          {error}
        </Notice>
      ) : null}

      {discussion.moderation ? (
        <div className="mt-5">
          <ModerationNotice notice={discussion.moderation} noun="discussion" />
        </div>
      ) : null}

      <div className="mt-5">
        {discussion.shielded ? (
          <div className="rounded-xl bg-surface-2 p-4 ring-1 ring-inset ring-line">
            <p className="flex items-center gap-2 text-sm font-medium">
              <EyeOffIcon className="size-4 text-muted" />
              Contains spoilers
            </p>
            <p className="mt-1 text-sm text-muted">{shieldNotice(subject)}</p>
            <button
              type="button"
              onClick={() => void reveal()}
              disabled={revealing}
              className="mt-3 text-sm font-medium text-accent underline underline-offset-4 hover:opacity-80 disabled:opacity-60"
            >
              {revealing ? 'Loading…' : 'Show the discussion anyway'}
            </button>
          </div>
        ) : (
          <>
            {discussion.containsSpoilers && subject.kind === 'media' ? (
              <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs text-muted ring-1 ring-inset ring-line">
                <EyeOffIcon className="size-3.5" />
                Spoilers · {spoilerScope(discussion.spoilerThrough, subject.media)}
              </p>
            ) : null}
            {discussion.body ? (
              <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                <MentionText text={discussion.body} />
              </p>
            ) : null}
          </>
        )}
      </div>

      {moderated ? null : (
        <div className="mt-5 flex flex-wrap items-center gap-1 text-muted">
          <VoteButton
            discussionId={discussion.id}
            voted={discussion.votedByMe}
            count={discussion.voteCount}
            signedIn={viewer !== null}
            own={own}
          />
          <a
            href="#comments"
            aria-label={repliesLabel(count)}
            className="ml-1 inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm tabular-nums hover:bg-surface-2 hover:text-fg"
          >
            <CommentIcon className="size-4" />
            {count}
          </a>
          {permissions.edit ? (
            <button type="button" className={ACTION} onClick={() => setEditing(true)}>
              Edit
            </button>
          ) : null}
          {permissions.lock ? (
            <button
              type="button"
              className={ACTION}
              disabled={busy}
              onClick={() =>
                void run(() =>
                  discussion.locked
                    ? discussionsApi.unlock(discussion.id)
                    : discussionsApi.lock(discussion.id),
                )
              }
            >
              {discussion.locked ? 'Open for replies' : 'Close to replies'}
            </button>
          ) : null}
          {permissions.pin ? (
            <button
              type="button"
              className={ACTION}
              disabled={busy}
              onClick={() =>
                void run(() =>
                  discussion.pinned
                    ? discussionsApi.unpin(discussion.id)
                    : discussionsApi.pin(discussion.id),
                )
              }
            >
              {discussion.pinned ? 'Unpin' : 'Pin to the top'}
            </button>
          ) : null}
          {permissions.delete ? (
            <button
              type="button"
              className={`${ACTION} hover:text-danger`}
              disabled={busy}
              onClick={() => void remove()}
            >
              Delete
            </button>
          ) : null}
          {own ? null : (
            <ReportButton
              entityType="discussion"
              entityId={discussion.id}
              signedIn={viewer !== null}
              className="ml-auto"
            />
          )}
        </div>
      )}
      {moderated && permissions.delete ? (
        <div className="mt-5">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>
            Delete this discussion
          </Button>
        </div>
      ) : null}

      {moderated ? null : (
        <div className="mt-10 border-t border-line pt-8">
          <h2 className="mb-5 font-display text-2xl">
            Replies <span className="text-base text-subtle">{count}</span>
          </h2>
          {showReplies && thread ? (
            <CommentThread
              subject={{ kind: 'discussion', id: discussion.id }}
              initial={thread}
              viewer={viewer}
              ownerId={null}
              closed={blocked && viewer !== null ? blocked : null}
              reveal={revealed}
              onCountChange={(delta) => setCount((current) => Math.max(current + delta, 0))}
            />
          ) : (
            <div id="comments">
              {showReplies ? (
                <CommentsSkeleton />
              ) : (
                <p className="rounded-xl px-5 py-4 text-sm text-muted ring-1 ring-inset ring-line">
                  The replies are hidden along with the discussion, because they may give things
                  away. Show the discussion to read them.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {permissions.edit ? (
        <DiscussionEditor
          open={editing}
          onClose={() => setEditing(false)}
          about={startingOf(discussion)}
          discussion={discussion}
          onSaved={(saved) => {
            setEditing(false);
            adopt(saved);
          }}
        />
      ) : null}
    </div>
  );
}
