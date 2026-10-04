import { Skeleton, SkeletonCircle } from '@/components/ui/skeleton';

/** Rows shaped like notifications, while the first page arrives. */
export function NotificationSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading notifications" className="space-y-1 px-1">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-start gap-3 rounded-xl px-3 py-3">
          <SkeletonCircle className="size-10 shrink-0" />
          <div className="min-w-0 flex-1 space-y-2 pt-0.5">
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-12" />
          </div>
        </div>
      ))}
    </div>
  );
}
