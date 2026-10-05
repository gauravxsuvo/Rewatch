'use client';

import type { Review } from '@rewatch/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { Artwork, Portrait } from '@/components/media/artwork';
import { ModerationNotice } from '@/components/moderation/moderation-notice';
import { ReportButton } from '@/components/moderation/report-dialog';
import { Stars } from '@/components/tracking/stars';
import { errorMessage } from '@/components/tracking/use-tracking';
import { CommentIcon, EyeOffIcon } from '@/components/ui/icons';
import { MentionText } from '@/components/ui/mention-text';
import { formatDate } from '@/lib/format';
import { fileSrc, mediaHref, profileHref } from '@/lib/media';
import { excerpt, plural, reviewHref, spoilerScope } from '@/lib/reviews';
import { formatCalendarDate } from '@/lib/tracking';
import { reviewsApi } from './api';
import { LikeButton } from './like-button';
import { ShareReviewButton } from './share-review';

/** How much of a review a card shows before "Read more". */
const CARD_EXCERPT = 480;

/**
 * Where the card appears: on a work's page (who wrote it), on a profile (what
 * it is about), or as the full review on its own page.
 */
export type ReviewContext = 'media' | 'profile' | 'page';

function SpoilerShield({
  review,
  onShow,
  pending,
  error,
}: {
  review: Review;
  onShow: () => void;
  pending: boolean;
  error: string | null;
}) {
  return (
    <div className="rounded-xl bg-surface-2 p-4 ring-1 ring-inset ring-line">
      <p className="flex items-center gap-2 text-sm font-medium">
        <EyeOffIcon className="size-4 text-muted" />
        Contains spoilers
      </p>
      <p className="mt-1 text-sm text-muted">
        This review spoils {spoilerScope(review.spoilerThrough, review.media)}, and the text is
        hidden until you have got that far.
      </p>
      <button
        type="button"
        onClick={onShow}
        disabled={pending}
        className="mt-3 text-sm font-medium text-accent underline underline-offset-4 hover:opacity-80 disabled:opacity-60"
      >
        {pending ? 'Loading…' : 'Show the review anyway'}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Meta({ review, href }: { review: Review; href: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
      {review.rating !== null ? <Stars rating={review.rating} className="text-base" /> : null}
      <Link href={href} className="hover:text-fg">
        {formatDate(review.publishedAt)}
      </Link>
      {review.editedAt ? <span className="text-subtle">edited</span> : null}
    </p>
  );
}

/** A review: author or work, rating, text behind the spoiler shield, likes and comments. */
export function ReviewCard({
  review: initial,
  viewerId,
  context,
  commentCount,
  onRevealed,
}: {
  review: Review;
  /** The signed-in account's id, or null. */
  viewerId: string | null;
  context: ReviewContext;
  /** A newer comment count than the review's own (comments change on the same page). */
  commentCount?: number;
  /** The viewer chose to read a shielded review. */
  onRevealed?: () => void;
}) {
  const [review, setReview] = useState(initial);
  // A new page of results replaces what we hold.
  const [source, setSource] = useState(initial);
  if (source !== initial) {
    setSource(initial);
    setReview(initial);
  }
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);

  async function reveal() {
    setRevealing(true);
    setRevealError(null);
    try {
      setReview(await reviewsApi.reveal(review.id));
      onRevealed?.();
    } catch (failure) {
      setRevealError(errorMessage(failure));
    } finally {
      setRevealing(false);
    }
  }

  const own = viewerId !== null && viewerId === review.author.id;
  const href = reviewHref(review.author.username, review.id);
  const name = review.author.displayName ?? review.author.username;
  const full = context === 'page';
  const shown =
    review.body === null
      ? null
      : full
        ? { text: review.body, truncated: false }
        : excerpt(review.body, CARD_EXCERPT);

  return (
    <article
      aria-label={`Review of ${review.media.title} by ${name}`}
      className="rounded-2xl p-5 ring-1 ring-line sm:p-6"
    >
      {context === 'profile' ? (
        <header className="flex gap-4">
          <Link href={mediaHref(review.media.address)} className="w-16 shrink-0">
            <Artwork
              seed={review.media.id}
              kind={review.media.kind}
              title={review.media.title}
              src={review.media.posterUrl}
              byline={review.media.byline}
              caption={review.media.releaseYear ? String(review.media.releaseYear) : null}
              sizes="64px"
            />
          </Link>
          <div className="min-w-0">
            <h3 className="font-display text-2xl leading-tight">
              <Link href={mediaHref(review.media.address)} className="hover:text-accent">
                {review.media.title}
              </Link>
              {review.media.releaseYear ? (
                <span className="ml-2 text-base text-subtle">{review.media.releaseYear}</span>
              ) : null}
            </h3>
            <div className="mt-1.5">
              <Meta review={review} href={href} />
            </div>
          </div>
        </header>
      ) : (
        <header className="flex items-center gap-3">
          <Link
            href={profileHref(review.author.username)}
            aria-label={`@${review.author.username}`}
          >
            <Portrait
              seed={review.author.id}
              name={name}
              src={fileSrc(review.author.avatarUrl)}
              size="sm"
            />
          </Link>
          <div className="min-w-0">
            <p className="truncate text-sm">
              <Link
                href={profileHref(review.author.username)}
                className="font-medium hover:text-accent"
              >
                {name}
              </Link>
              {own ? (
                <span className="ml-2 rounded-full bg-accent/10 px-2 py-0.5 text-xs text-accent">
                  You
                </span>
              ) : null}
            </p>
            <Meta review={review} href={href} />
          </div>
        </header>
      )}

      {review.watchedOn ? (
        <p className="mt-3 text-sm text-subtle">
          {review.media.kind === 'album' || review.media.kind === 'track' ? 'Listened' : 'Watched'}{' '}
          {formatCalendarDate(review.watchedOn)}
        </p>
      ) : null}

      {review.moderation ? (
        <div className="mt-4">
          <ModerationNotice notice={review.moderation} noun="review" />
        </div>
      ) : null}

      <div className="mt-4">
        {review.shielded ? (
          <SpoilerShield
            review={review}
            onShow={() => void reveal()}
            pending={revealing}
            error={revealError}
          />
        ) : (
          <>
            {review.containsSpoilers ? (
              <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs text-muted ring-1 ring-inset ring-line">
                <EyeOffIcon className="size-3.5" />
                Spoilers · {spoilerScope(review.spoilerThrough, review.media)}
              </p>
            ) : null}
            {shown ? (
              <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                <MentionText text={shown.text} />
              </p>
            ) : null}
            {shown?.truncated ? (
              <Link
                href={href}
                className="mt-2 inline-block text-sm font-medium text-accent underline underline-offset-4"
              >
                Read the full review
              </Link>
            ) : null}
          </>
        )}
      </div>

      {review.moderation ? null : (
        <footer className="mt-4 flex flex-wrap items-center gap-1 text-muted">
          <LikeButton
            liked={review.likedByMe}
            count={review.likeCount}
            signedIn={viewerId !== null}
            own={own}
            noun="review"
            like={() => reviewsApi.like(review.id)}
            unlike={() => reviewsApi.unlike(review.id)}
          />
          <Link
            href={full ? '#comments' : `${href}#comments`}
            aria-label={plural(commentCount ?? review.commentCount, 'comment')}
            className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm tabular-nums hover:bg-surface-2 hover:text-fg"
          >
            <CommentIcon className="size-4" />
            {commentCount ?? review.commentCount}
          </Link>
          {review.shielded ? null : (
            <ShareReviewButton
              reviewId={review.id}
              username={review.author.username}
              title={review.media.title}
            />
          )}
          {own ? null : (
            <ReportButton
              entityType="review"
              entityId={review.id}
              signedIn={viewerId !== null}
              className="ml-auto"
            />
          )}
        </footer>
      )}
    </article>
  );
}
