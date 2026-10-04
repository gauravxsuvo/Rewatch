'use client';

import type { Comment, Page, Review } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { mediaHref } from '@/lib/media';
import { reviewsApi } from './api';
import { CommentThread } from './comment-thread';
import { ReviewCard } from './review-card';
import { ReviewEditor } from './review-editor';
import { CommentsSkeleton } from '@/components/ui/page-skeletons';

/**
 * The interactive part of a review's own page: the review, edit and delete for
 * its author, and the conversation under it. Comments stay behind the same
 * spoiler shield as the review: they tend to talk about it.
 */
export function ReviewConversation({
  review: initial,
  comments,
  viewer,
}: {
  review: Review;
  /** Null while the review is shielded: the conversation is only fetched once it is shown. */
  comments: Page<Comment> | null;
  viewer: { id: string; username: string } | null;
}) {
  const router = useRouter();
  const [review, setReview] = useState(initial);
  const [count, setCount] = useState(initial.commentCount);
  const [thread, setThread] = useState(comments);
  const [revealed, setRevealed] = useState(!initial.shielded);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const own = viewer !== null && viewer.id === review.author.id;

  /** The viewer chose to read the review: bring in the comments too. */
  async function onRevealed() {
    setRevealed(true);
    if (thread) return;
    try {
      setThread(await reviewsApi.comments({ kind: 'review', id: review.id }));
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  async function remove() {
    if (!window.confirm('Delete this review? Its comments will go with it.')) return;
    setError(null);
    try {
      await reviewsApi.remove(review.id);
      router.push(mediaHref(review.media.address));
      router.refresh();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <div>
      {own ? (
        <div className="mb-4 flex flex-wrap gap-2">
          {/* A review moderators acted on cannot be reworked back into view: only deleted. */}
          {review.moderation ? null : (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              Edit review
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => void remove()}>
            Delete
          </Button>
        </div>
      ) : null}
      {error ? (
        <Notice tone="danger" className="mb-4">
          {error}
        </Notice>
      ) : null}

      <ReviewCard
        review={review}
        viewerId={viewer?.id ?? null}
        context="page"
        commentCount={count}
        onRevealed={() => void onRevealed()}
      />

      {review.moderation ? null : (
        <div className="mt-10">
          <h2 className="mb-5 font-display text-2xl">
            Comments <span className="text-base text-subtle">{count}</span>
          </h2>
          {revealed && thread ? (
            <CommentThread
              subject={{ kind: 'review', id: review.id }}
              initial={thread}
              viewer={viewer}
              ownerId={review.author.id}
              onCountChange={(delta) => setCount((current) => Math.max(current + delta, 0))}
            />
          ) : (
            <div id="comments">
              {revealed ? (
                <CommentsSkeleton />
              ) : (
                <p className="rounded-xl px-5 py-4 text-sm text-muted ring-1 ring-inset ring-line">
                  The conversation is hidden along with the review, because it may give things away.
                  Show the review to read it.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {own && !review.moderation ? (
        <ReviewEditor
          open={editing}
          onClose={() => setEditing(false)}
          media={{ id: review.media.id, kind: review.media.kind, title: review.media.title }}
          review={review}
          onSaved={(saved) => {
            setReview(saved);
            setEditing(false);
          }}
        />
      ) : null}
    </div>
  );
}
