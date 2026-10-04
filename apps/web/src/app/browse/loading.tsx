import { GridSkeleton, PageSkeleton, TabsSkeleton } from '@/components/ui/page-skeletons';
import { Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return (
    <PageSkeleton>
      <Skeleton className="h-11 w-48 sm:h-12" />
      <Skeleton className="mt-4 h-4 w-72 max-w-full" />
      <div className="mt-10">
        <TabsSkeleton count={4} />
      </div>
      <div className="mt-6 flex gap-2">
        <Skeleton className="h-10 w-36 rounded-full" />
        <Skeleton className="h-10 w-32 rounded-full" />
        <Skeleton className="h-10 w-32 rounded-full" />
      </div>
      <div className="mt-10">
        <GridSkeleton count={12} />
      </div>
    </PageSkeleton>
  );
}
