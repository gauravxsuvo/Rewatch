import type { Comment, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Artwork } from '@/components/media/artwork';
import { ReviewConversation } from '@/components/reviews/review-conversation';
import { apiServer } from '@/lib/api/server';
import { mediaHref, profileHref } from '@/lib/media';
import { excerpt, reviewHref } from '@/lib/reviews';
import { preview } from '@/lib/og-meta';
import { getReview } from '@/lib/reviews-data';
import { getViewer } from '@/lib/session';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/review/[id]'>): Promise<Metadata> {
  const review = await getReview((await params).id);
  const author = review.author.displayName ?? `@${review.author.username}`;
  const title = `${review.media.title}, a review by ${author}`;
  // A spoiler review's text is never sent to people it is shielded from: the
  // description is generic for everyone, so previews cannot give things away.
  const description =
    review.body && !review.containsSpoilers
      ? excerpt(review.body, 180).text
      : `A review of ${review.media.title} on Rewatch.`;
  return {
    title,
    description,
    ...preview({
      title,
      description,
      path: `/og/review/${review.id}`,
      alt: `A review of ${review.media.title} by ${author} on Rewatch`,
      type: 'article',
    }),
  };
}

export default async function ReviewPage({ params }: PageProps<'/u/[username]/review/[id]'>) {
  const { username, id } = await params;
  const review = await getReview(id);
  // The canonical address carries the author's current username.
  if (review.author.username.toLowerCase() !== username.toLowerCase()) {
    redirect(reviewHref(review.author.username, review.id));
  }
  const viewer = await getViewer().catch(() => null);
  // The conversation is fetched only for readers who see the review; a shielded
  // reader gets it when they choose to show it.
  // (Moderators acted on it: its conversation is out of reach for everyone, its author included.)
  const comments =
    review.shielded || review.moderation
      ? null
      : await apiServer<Page<Comment>>(`/reviews/${review.id}/comments?limit=20`).catch(
          () => ({ items: [], nextCursor: null }) satisfies Page<Comment>,
        );
  const { media } = review;
  const name = review.author.displayName ?? `@${review.author.username}`;

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <header className="flex gap-5">
        <Link href={mediaHref(media.address)} className="w-24 shrink-0 sm:w-28">
          <Artwork
            seed={media.id}
            kind={media.kind}
            title={media.title}
            src={media.posterUrl}
            byline={media.byline}
            caption={media.releaseYear ? String(media.releaseYear) : null}
            sizes="112px"
            priority
          />
        </Link>
        <div className="min-w-0 self-end">
          <p className="text-sm text-muted">
            Review by{' '}
            <Link href={profileHref(review.author.username)} className="font-medium hover:text-fg">
              {name}
            </Link>
          </p>
          <h1 className="mt-1 font-display text-4xl leading-tight sm:text-5xl">
            <Link href={mediaHref(media.address)} className="hover:text-accent">
              {media.title}
            </Link>
            {media.releaseYear ? (
              <span className="ml-3 text-2xl text-subtle">{media.releaseYear}</span>
            ) : null}
          </h1>
          {media.byline ? <p className="mt-1 text-muted">{media.byline}</p> : null}
        </div>
      </header>

      <div className="mt-10">
        <ReviewConversation
          review={review}
          comments={comments}
          viewer={viewer ? { id: viewer.id, username: viewer.username } : null}
        />
      </div>
    </div>
  );
}
