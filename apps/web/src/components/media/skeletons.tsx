import { cn } from '@/lib/cn';

function Bone({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-surface-2', className)} />;
}

/** Mirrors the media page layout while it loads. */
export function MediaPageSkeleton({ shape = 'poster' }: { shape?: 'poster' | 'square' }) {
  return (
    <div
      className="mx-auto w-full max-w-6xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14"
      aria-busy="true"
      aria-label="Loading"
    >
      <div className="grid gap-8 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-12">
        <Bone
          className={cn(
            'w-full max-w-64 rounded-lg md:max-w-none',
            shape === 'poster' ? 'aspect-[2/3]' : 'aspect-square',
          )}
        />
        <div>
          <Bone className="h-4 w-32" />
          <Bone className="mt-4 h-12 w-3/4" />
          <Bone className="mt-6 h-4 w-56" />
          <Bone className="mt-3 h-4 w-40" />
          <div className="mt-6 flex gap-2">
            <Bone className="h-7 w-20 rounded-full" />
            <Bone className="h-7 w-24 rounded-full" />
            <Bone className="h-7 w-16 rounded-full" />
          </div>
          <Bone className="mt-8 h-4 w-full max-w-2xl" />
          <Bone className="mt-2 h-4 w-full max-w-xl" />
          <Bone className="mt-2 h-4 w-2/3 max-w-lg" />
        </div>
      </div>
    </div>
  );
}

export function PersonPageSkeleton() {
  return (
    <div
      className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16"
      aria-busy="true"
      aria-label="Loading"
    >
      <div className="flex items-center gap-6">
        <Bone className="size-28 rounded-full sm:size-36" />
        <div className="flex-1">
          <Bone className="h-4 w-24" />
          <Bone className="mt-4 h-11 w-2/3 max-w-md" />
          <Bone className="mt-4 h-4 w-48" />
        </div>
      </div>
      <div className="mt-14 grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Bone key={i} className="aspect-[2/3] rounded-lg" />
        ))}
      </div>
    </div>
  );
}

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
      aria-busy="true"
      aria-label="Loading"
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <Bone className="aspect-[2/3] rounded-lg" />
          <Bone className="mt-3 h-3.5 w-3/4" />
          <Bone className="mt-2 h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}
