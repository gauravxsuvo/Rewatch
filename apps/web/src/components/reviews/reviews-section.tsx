import type { Page, Review } from '@rewatch/contracts';
import { apiServer } from '@/lib/api/server';
import { ReviewList } from './review-list';

/** What people wrote about a work: the most popular reviews first, with tabs for the rest. */
export async function ReviewsSection({
  mediaId,
  viewerId,
}: {
  mediaId: string;
  viewerId: string | null;
}) {
  let initial: Page<Review>;
  try {
    initial = await apiServer<Page<Review>>(`/media/${mediaId}/reviews?sort=popular&limit=10`);
  } catch {
    return null; // reviews failing must not take the page down with them
  }
  return (
    <section
      id="reviews"
      aria-labelledby="reviews-heading"
      className="scroll-mt-24 border-t border-line py-10 sm:py-12"
    >
      <h2 id="reviews-heading" className="mb-8 font-display text-3xl">
        Reviews
      </h2>
      <ReviewList mediaId={mediaId} initial={initial} viewerId={viewerId} />
    </section>
  );
}
