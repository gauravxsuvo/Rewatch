import 'server-only';
import type { Profile, Review } from '@rewatch/contracts';
import { apiPublic, apiServer } from '@/lib/api/server';
import { artworkShape } from '@/lib/media';
import {
  cardIdentity,
  halvesOf,
  initialsOf,
  printable,
  printableTitle,
  quoteOf,
} from '@/lib/share';
import { fetchArtwork, fetchUpload, SHAPES, type ImageShape } from './images';
import { optional, printedLink } from './read';

/** How a work's cover is cut: posters are tall, records are square, an episode is a still. */
export type CoverShape = ReturnType<typeof artworkShape>;

export interface ReviewFacts {
  review: Review;
  /** The author's profile, as far as the reader may see it (for their picture and banner). */
  author: Profile | null;
}

/**
 * Reads a review and its author. With `asVisitor` nothing of the reader is sent, so the result is
 * what everyone may read. Null when there is no such review for this reader (hidden, removed,
 * under moderation, or never there).
 */
export async function readReview(id: string, asVisitor: boolean): Promise<ReviewFacts | null> {
  const read = asVisitor ? apiPublic : apiServer;
  const review = await optional(read<Review>(`/reviews/${encodeURIComponent(id)}`));
  // A review that moderators acted on is shown to nobody as a card.
  if (!review || review.moderation) return null;
  const author = await optional(read<Profile>(`/users/${review.author.username}`));
  return { review, author };
}

export interface ReviewCardData {
  authorName: string;
  authorHandle: string;
  showHandle: boolean;
  initials: string;
  avatar: string | null;
  title: string;
  /** "2016 · Denis Villeneuve", when there is anything to say. */
  subtitle: string | null;
  cover: string | null;
  coverShape: CoverShape;
  /** Half stars, 0 to 10; 0 when the review has no rating. */
  halves: number;
  quote: string | null;
  spoilers: boolean;
}

const COVER_SHAPES: Record<CoverShape, ImageShape> = {
  poster: SHAPES.poster,
  square: SHAPES.square,
  still: SHAPES.still,
};

/** Everything the 9:16 review card prints, for the person asking. Null when they may not see it. */
export async function loadReviewCard(id: string): Promise<ReviewCardData | null> {
  const facts = await readReview(id, false);
  if (!facts) return null;
  const { review } = facts;
  const { media, author } = review;
  const shape = artworkShape(media.kind);
  const [cover, avatar] = await Promise.all([
    fetchArtwork(media.posterUrl, COVER_SHAPES[shape]),
    fetchUpload(author.avatarUrl, SHAPES.avatar),
  ]);
  const { name, showHandle } = cardIdentity(author.displayName, author.username);
  const byline = media.byline && printable(media.byline) === media.byline ? media.byline : null;
  const { quote, spoilers } = quoteOf(review, 230);
  return {
    authorName: name,
    authorHandle: author.username,
    showHandle,
    initials: initialsOf(name),
    avatar,
    title: printableTitle(media.title, null),
    subtitle: [media.releaseYear, byline].filter(Boolean).join(' · ') || null,
    cover,
    coverShape: shape,
    halves: halvesOf(review.rating),
    quote,
    spoilers,
  };
}

/** The link printed or copied for a review. */
export const reviewLink = (username: string, id: string) =>
  printedLink(`/@${username}/review/${id}`);
