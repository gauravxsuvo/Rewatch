import { cn } from '@/lib/cn';

/**
 * A pulsing placeholder in the shape of what is on its way. It is decorative: put
 * `aria-busy` and an `aria-label` on whatever holds a group of them, not on each one.
 */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-line/80', className)} />;
}

/** A round placeholder, for a portrait. */
export function SkeletonCircle({ className }: { className?: string }) {
  return <Skeleton className={cn('rounded-full', className)} />;
}

/** `lines` stacked lines of text, the last one shorter. */
export function SkeletonText({ lines = 2, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('space-y-2', className)}>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton
          key={index}
          className={cn('h-3.5', index === lines - 1 && lines > 1 ? 'w-2/3' : 'w-full')}
        />
      ))}
    </div>
  );
}
