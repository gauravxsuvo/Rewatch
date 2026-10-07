'use client';

import type { MediaKind } from '@rewatch/contracts';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { MusicIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { ARTWORK_RETRY_MS, artworkRetries, artworkShape, hashIndex, KIND_LABEL } from '@/lib/media';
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
 * images or grey boxes. A cover from a slow source is asked for again a couple of times first
 * (`artworkRetries`): the lettered cover shows while it waits and the picture fades in over it
 * if it arrives, so an album that has no cover never shows a broken image.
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
  // Gave up for good: the lettered cover stays.
  const [failed, setFailed] = useState(false);
  // The look at the picture: the first is 0, each retry adds one.
  const [attempt, setAttempt] = useState(0);
  // The last look failed and the next one is not yet due.
  const [waiting, setWaiting] = useState(false);
  // A retried picture has arrived, so it is shown over the lettered cover.
  const [arrived, setArrived] = useState(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(retryTimer.current), []);
  const retries = src ? artworkRetries(src) : 0;

  function missed() {
    if (attempt >= retries) {
      setFailed(true);
      return;
    }
    setWaiting(true);
    retryTimer.current = setTimeout(
      () => {
        setAttempt(attempt + 1);
        setWaiting(false);
      },
      ARTWORK_RETRY_MS * (attempt + 1),
    );
  }

  const shape = SHAPES[artworkShape(kind)];
  const frame = cn(
    'relative overflow-hidden rounded-lg ring-1 ring-inset ring-black/10 dark:ring-white/10',
    shape,
    className,
  );
  const wanted = !!src && !failed;

  if (wanted && attempt === 0 && !waiting) {
    return (
      <div className={cn(frame, 'bg-surface-2')}>
        <Image
          src={src}
          alt=""
          fill
          sizes={sizes}
          priority={priority}
          className="object-cover"
          onError={missed}
        />
      </div>
    );
  }

  // A retry of the picture, invisible until it has loaded. A new key is a new request: the
  // browser does not keep a failed answer.
  const retry =
    wanted && !waiting ? (
      <Image
        key={attempt}
        src={src}
        alt=""
        fill
        sizes={sizes}
        className={cn(
          'object-cover transition-opacity duration-300',
          arrived ? 'opacity-100' : 'opacity-0',
        )}
        onLoad={() => setArrived(true)}
        onError={missed}
      />
    ) : null;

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
        {retry}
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
      {retry}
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
