'use client';

import { ShareCardButton } from '@/components/share/share-card-button';
import { reviewHref } from '@/lib/reviews';

/** Share a review as a 9:16 picture for Stories and Status. */
export function ShareReviewButton({
  reviewId,
  username,
  title,
  className,
}: {
  reviewId: string;
  /** The author's username: the link and the file name carry it. */
  username: string;
  /** The reviewed work's title, for the dialog. */
  title: string;
  className?: string;
}) {
  return (
    <ShareCardButton
      cardPath={`/share/review/${encodeURIComponent(reviewId)}`}
      linkPath={reviewHref(username, reviewId)}
      fileName={`rewatch-review-${reviewId.slice(0, 8)}`}
      title="Share this review"
      alt={`Share card for the review of ${title}`}
      trigger="quiet"
      className={className}
    />
  );
}
