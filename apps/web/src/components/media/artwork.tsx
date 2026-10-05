'use client';

import type { MediaKind } from '@rewatch/contracts';
import Image from 'next/image';
import { useState } from 'react';
import { MusicIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { artworkShape, hashIndex, KIND_LABEL } from '@/lib/media';
import { isTrustedArtwork } from '@/lib/share';

const TONES = [
  'bg-art-1',
  'bg-art-2',
  'bg-art-3',
  'bg-art-4',
  'bg-art-5',
  'bg-art-6',
  'bg-art-7',
  'bg-art-8',
] as const;

const SHAPES = {
  poster: 'aspect-[2/3]',
  square: 'aspect-square',
  still: 'aspect-video',
} as const;

interface ArtworkProps {
  /** Stable identity for the placeholder tone (the media id). */
  seed: string;
  kind: MediaKind;
  title: string;
  src?: string | null;
  byline?: string | null;
  /** Small label on the placeholder (year, "Season 2"…). */
  caption?: string | null;
  /** Hero artwork gets larger placeholder type; a thumb is a small cover in a list row. */
  size?: 'card' | 'hero' | 'thumb';
  /** Rendered width hint for the image optimiser. */
  sizes?: string;
  priority?: boolean;
  className?: string;
}

/**
 * Cover art for any media item. Works without images (or whose image fails to
 * load) get a typographic cover in a stable tone, so grids never show broken
 * images or grey boxes.
 */
export function Artwork({
  seed,
  kind,
  title,
  src,
  byline,
  caption,
  size = 'card',
  sizes = '(min-width: 1024px) 200px, 40vw',
  priority,
  className,
}: ArtworkProps) {
  const [failed, setFailed] = useState(false);
  const shape = SHAPES[artworkShape(kind)];
  const frame = cn(
    'relative overflow-hidden rounded-lg ring-1 ring-inset ring-black/10 dark:ring-white/10',
    shape,
    className,
  );

  if (src && !failed) {
    return (
      <div className={cn(frame, 'bg-surface-2')}>
        <Image
          src={src}
          alt=""
          fill
          sizes={sizes}
          priority={priority}
          className="object-cover"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  if (size === 'thumb') {
    // Too small for lettering: just the tone and a note.
    return (
      <div
        aria-hidden
        className={cn(
          frame,
          TONES[hashIndex(seed, TONES.length)],
          'grid place-items-center text-art-fg',
        )}
      >
        <MusicIcon className="size-1/2 opacity-70" />
      </div>
    );
  }

  const hero = size === 'hero';
  return (
    <div
      aria-hidden
      className={cn(
        frame,
        TONES[hashIndex(seed, TONES.length)],
        'flex flex-col justify-between text-art-fg',
        hero ? 'p-5 sm:p-6' : 'p-3',
      )}
    >
      <p
        className={cn(
          'font-medium uppercase tracking-[0.18em] opacity-60',
          hero ? 'text-xs' : 'text-[9px] sm:text-[10px]',
        )}
      >
        {caption ?? KIND_LABEL[kind]}
      </p>
      <div className="min-w-0">
        <p
          className={cn(
            'font-display leading-[1.05] [overflow-wrap:anywhere]',
            hero
              ? artworkShape(kind) === 'still'
                ? 'line-clamp-2 text-2xl sm:text-3xl'
                : 'text-3xl sm:text-4xl'
              : 'line-clamp-4 text-lg sm:text-xl',
          )}
        >
          {title}
        </p>
        {byline ? (
          <p className={cn('mt-2 truncate italic opacity-70', hero ? 'text-sm' : 'text-[11px]')}>
            {byline}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Round portrait for people, with a monogram fallback. */
export function Portrait({
  seed,
  name,
  src,
  size = 'md',
  className,
}: {
  seed: string;
  name: string;
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const dimensions = {
    sm: 'size-10 text-base',
    md: 'size-14 text-xl',
    lg: 'size-28 text-5xl sm:size-36 sm:text-6xl',
  }[size];
  const frame = cn(
    'relative shrink-0 overflow-hidden rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/10',
    dimensions,
    className,
  );
  if (src && !failed) {
    return (
      <div className={cn(frame, 'bg-surface-2')}>
        <Image
          src={src}
          alt=""
          fill
          sizes="144px"
          // Only catalog photos (TMDB and friends) go through the optimiser. A profile picture is
          // already a resized WebP, on our API (`/api/v1/files/…`) or on the CDN, and the
          // optimiser refuses a host it was not told about.
          unoptimized={!isTrustedArtwork(src)}
          className="object-cover"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
  return (
    <div
      aria-hidden
      className={cn(
        frame,
        TONES[hashIndex(seed, TONES.length)],
        'grid place-items-center font-display text-art-fg',
      )}
    >
      {initials}
    </div>
  );
}
