import type { ReactNode } from 'react';
import { GridSkeleton } from '@/components/media/skeletons';
import { cn } from '@/lib/cn';
import { Skeleton, SkeletonCircle, SkeletonText } from './skeleton';

const WIDTH = {
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl',
  '5xl': 'max-w-5xl',
  '6xl': 'max-w-6xl',
} as const;

/**
 * The frame every page skeleton sits in: the same width and gutters as the page it stands in
 * for, announced to screen readers as one busy region instead of many grey boxes.
 */
export function PageSkeleton({
  width = '6xl',
  top = 'pt-12 sm:pt-16',
  children,
}: {
  width?: keyof typeof WIDTH;
  top?: string;
  children: ReactNode;
}) {
  return (
    <div aria-busy="true" className={cn('mx-auto w-full px-5 pb-24 sm:px-8', WIDTH[width], top)}>
      <span role="status" className="sr-only">
        Loading
      </span>
      {children}
    </div>
  );
}

/** A page title with a line under it, and a small line above when the page has one. */
export function HeadingSkeleton({ eyebrow = false }: { eyebrow?: boolean }) {
  return (
    <div>
      {eyebrow ? <Skeleton className="h-4 w-24" /> : null}
      <Skeleton className={cn('h-11 w-64 max-w-full sm:h-12 sm:w-80', eyebrow && 'mt-3')} />
      <Skeleton className="mt-4 h-4 w-80 max-w-full" />
    </div>
  );
}

/** A row of pill-shaped filters. */
export function ChipsSkeleton({ count = 5, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className="h-8 w-20 rounded-full" />
      ))}
    </div>
  );
}

/** Underlined tabs. */
export function TabsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="flex gap-6 border-b border-line pb-3">
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className="h-4 w-16" />
      ))}
    </div>
  );
}

/** Rows with a thumbnail, a portrait or nothing at the left, and two lines of text. */
export function RowsSkeleton({
  rows = 6,
  lead = 'poster',
  divided = true,
}: {
  rows?: number;
  lead?: 'poster' | 'avatar' | 'none';
  divided?: boolean;
}) {
  return (
    <div className={cn(divided && 'divide-y divide-line')}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4 py-4">
          {lead === 'poster' ? (
            <Skeleton className="aspect-[2/3] w-12 shrink-0 rounded-md" />
          ) : null}
          {lead === 'avatar' ? <SkeletonCircle className="size-11 shrink-0" /> : null}
          <div className="min-w-0 flex-1">
            <Skeleton className="h-4 w-1/2 max-w-xs" />
            <Skeleton className="mt-2.5 h-3.5 w-1/3 max-w-[12rem]" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** One shelf: a heading and a row of posters. */
export function ShelfSkeleton({ posters = 6 }: { posters?: number }) {
  return (
    <section className="mt-12 first:mt-10">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="mt-3 h-4 w-72 max-w-full" />
      <div className="mt-6 flex gap-5 overflow-hidden">
        {Array.from({ length: posters }, (_, index) => (
          <Skeleton key={index} className="aspect-[2/3] w-36 shrink-0 rounded-lg sm:w-40" />
        ))}
      </div>
    </section>
  );
}

/** Square-ish tiles, for lists and moods. */
export function TilesSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="rounded-2xl p-5 ring-1 ring-inset ring-line">
          <Skeleton className="h-5 w-2/3" />
          <SkeletonText lines={2} className="mt-4" />
        </div>
      ))}
    </div>
  );
}

/** Fields of a form: a label and a box each, then a button. */
export function FormSkeleton({ fields = 4 }: { fields?: number }) {
  return (
    <div className="space-y-6">
      {Array.from({ length: fields }, (_, index) => (
        <div key={index}>
          <Skeleton className="h-4 w-28" />
          <Skeleton className="mt-2.5 h-11 w-full rounded-lg" />
        </div>
      ))}
      <Skeleton className="h-10 w-32 rounded-full" />
    </div>
  );
}

export { GridSkeleton };

/** Comments on their way: a portrait and a few lines each. */
export function CommentsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading comments" className="space-y-6">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex gap-3">
          <SkeletonCircle className="size-9 shrink-0" />
          <div className="min-w-0 flex-1">
            <Skeleton className="h-3.5 w-32" />
            <SkeletonText lines={2} className="mt-3" />
          </div>
        </div>
      ))}
    </div>
  );
}
