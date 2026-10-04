'use client';

import { useState, type KeyboardEvent } from 'react';
import { StarGlyph } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import {
  formatStars,
  halfFromPointer,
  halvesAfterKey,
  halvesToRating,
  ratingLabel,
  ratingToHalves,
} from '@/lib/tracking';

/** One star, empty, half or full. The glyph keeps its size while its wrapper clips it. */
function Star({ fill }: { fill: 0 | 0.5 | 1 }) {
  return (
    <span className="relative inline-block size-[1em] shrink-0">
      <StarGlyph className="absolute inset-0 text-line-strong" />
      {fill > 0 ? (
        <span
          className="absolute inset-y-0 left-0 overflow-hidden"
          style={{ width: `${fill * 100}%` }}
        >
          <StarGlyph className="text-star" />
        </span>
      ) : null}
    </span>
  );
}

function StarRow({ halves }: { halves: number }) {
  return (
    <>
      {[0, 1, 2, 3, 4].map((index) => {
        const left = halves - index * 2;
        return <Star key={index} fill={left >= 2 ? 1 : left === 1 ? 0.5 : 0} />;
      })}
    </>
  );
}

/** A read-only rating, e.g. on cards and lists. Size follows the font size. */
export function Stars({ rating, className }: { rating: number | null; className?: string }) {
  return (
    <span
      role="img"
      aria-label={ratingLabel(rating)}
      className={cn('inline-flex items-center gap-px', className)}
    >
      <StarRow halves={ratingToHalves(rating)} />
    </span>
  );
}

/**
 * Rate in half-stars with the pointer (click the left or right half of a star;
 * click the current rating again to clear) or the keyboard: arrows step by half a
 * star, 1–5 set whole stars, 0 / Backspace / Home clear, End gives five stars.
 */
export function RatingInput({
  value,
  onChange,
  onEnter,
  label = 'Your rating',
  disabled,
  className,
}: {
  value: number | null;
  onChange: (rating: number | null) => void;
  /** Enter on the widget (e.g. submit the surrounding form). */
  onEnter?: () => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const halves = ratingToHalves(value);

  const halfAt = (event: { currentTarget: HTMLElement; clientX: number }) => {
    const box = event.currentTarget.getBoundingClientRect();
    return halfFromPointer(event.clientX - box.left, box.width);
  };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Enter') {
      if (onEnter) {
        event.preventDefault();
        onEnter();
      }
      return;
    }
    const next = halvesAfterKey(event.key, halves);
    if (next === undefined) return;
    event.preventDefault();
    if (next !== halves) onChange(halvesToRating(next));
  }

  return (
    <div className={cn('inline-flex items-center gap-3', className)}>
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={10}
        aria-valuenow={halves}
        aria-valuetext={ratingLabel(value)}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        onPointerMove={(event) => {
          if (!disabled && event.pointerType === 'mouse') setHover(halfAt(event));
        }}
        onPointerLeave={() => setHover(null)}
        onClick={(event) => {
          if (disabled) return;
          const half = halfAt(event);
          onChange(half === halves ? null : halvesToRating(half));
        }}
        className={cn(
          'inline-flex cursor-pointer items-center gap-px rounded-md text-3xl touch-manipulation',
          disabled && 'cursor-not-allowed opacity-60',
        )}
      >
        <StarRow halves={hover ?? halves} />
      </div>
      <span className="min-w-8 text-sm tabular-nums text-muted" aria-hidden>
        {formatStars(hover !== null ? halvesToRating(hover) : value) || 'Rate'}
      </span>
    </div>
  );
}
