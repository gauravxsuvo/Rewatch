import { AGE_CHOICES, AGE_CHOICE_RATINGS, type ContentRating } from '@rewatch/contracts';
import Link from 'next/link';
import { browseHref } from '@/lib/discovery';
import { RATING_HINT } from '@/lib/facts';

/**
 * The age certification of a film or series, as the box it is printed in. It leads to the works
 * with the same rating, so the badge is also a way in to the filter.
 */
export function RatingBadge({ rating, kind }: { rating: ContentRating; kind: 'film' | 'series' }) {
  const choice = AGE_CHOICES.find((candidate) => AGE_CHOICE_RATINGS[candidate].includes(rating));
  return (
    <Link
      href={browseHref({ kind, rated: choice ? [choice] : undefined })}
      title={RATING_HINT[rating]}
      className="inline-flex h-6 items-center rounded-md px-2 text-xs font-semibold tracking-wide text-fg ring-1 ring-inset ring-line-strong hover:bg-surface-2"
    >
      <span aria-hidden>{rating}</span>
      <span className="sr-only">
        Rated {rating}: {RATING_HINT[rating]}
      </span>
    </Link>
  );
}

/** "Explicit": the lyrics of an album or song are marked so. */
export function ExplicitBadge() {
  return (
    <span
      title="The lyrics are marked explicit"
      className="inline-flex h-6 items-center rounded-md bg-fg px-2 text-xs font-semibold tracking-wide text-bg"
    >
      Explicit
    </span>
  );
}

/** The small square beside an explicit song in a tracklist. */
export function ExplicitMark() {
  return (
    <span
      title="Explicit lyrics"
      className="inline-grid size-[18px] shrink-0 place-items-center rounded-[4px] bg-subtle text-[11px] font-bold leading-none text-bg"
    >
      <span aria-hidden>E</span>
      <span className="sr-only">Explicit</span>
    </span>
  );
}
