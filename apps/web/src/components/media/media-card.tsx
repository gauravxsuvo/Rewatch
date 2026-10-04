import type { MediaSummary } from '@rewatch/contracts';
import Link from 'next/link';
import { cn } from '@/lib/cn';
import { artworkShape, mediaHref } from '@/lib/media';
import { Artwork } from './artwork';

/** Artwork + title + one line of context; links to the item. */
export function MediaCard({
  media,
  caption,
  meta,
  uniform,
  className,
}: {
  media: MediaSummary;
  /** Overrides the placeholder label (e.g. "Season 2"). */
  caption?: string;
  /** Line under the title; defaults to year · byline. */
  meta?: string | null;
  /** In grids mixing posters and square covers: keep every card poster-height. */
  uniform?: boolean;
  className?: string;
}) {
  const line =
    meta === undefined
      ? [media.releaseYear, media.byline].filter(Boolean).join(' · ') || null
      : meta;
  const artwork = (
    <Artwork
      seed={media.id}
      kind={media.kind}
      title={media.title}
      src={media.posterUrl}
      byline={media.byline}
      caption={caption ?? (media.releaseYear ? String(media.releaseYear) : null)}
      className="w-full transition-transform duration-200 group-hover:-translate-y-0.5"
    />
  );
  return (
    <Link href={mediaHref(media.address)} className={cn('group block min-w-0', className)}>
      {uniform && artworkShape(media.kind) !== 'poster' ? (
        <div className="flex aspect-[2/3] flex-col justify-end">{artwork}</div>
      ) : (
        artwork
      )}
      <p className="mt-2.5 truncate text-sm font-medium group-hover:text-accent">{media.title}</p>
      {line ? <p className="truncate text-sm text-subtle">{line}</p> : null}
    </Link>
  );
}

/** Responsive grid of cards; square art (music) gets more columns. */
export function MediaGrid({
  children,
  shape = 'poster',
  className,
}: {
  children: React.ReactNode;
  shape?: 'poster' | 'square';
  className?: string;
}) {
  return (
    <div
      className={cn(
        'grid gap-x-4 gap-y-7 sm:gap-x-5',
        shape === 'poster'
          ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6'
          : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5',
        className,
      )}
    >
      {children}
    </div>
  );
}
