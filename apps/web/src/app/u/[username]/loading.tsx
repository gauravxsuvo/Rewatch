import {
  GridSkeleton,
  PageSkeleton,
  RowsSkeleton,
  TabsSkeleton,
} from '@/components/ui/page-skeletons';
import { Skeleton, SkeletonCircle } from '@/components/ui/skeleton';

/** A profile and its pages: the person, their tabs, then what the page lists. */
export default function Loading() {
  return (
    <PageSkeleton width="5xl" top="pt-10 sm:pt-14">
      <div className="flex items-center gap-5">
        <SkeletonCircle className="size-20 shrink-0 sm:size-24" />
        <div className="min-w-0 flex-1">
          <Skeleton className="h-9 w-56 max-w-full" />
          <Skeleton className="mt-3 h-4 w-40" />
        </div>
      </div>
      <div className="mt-10">
        <TabsSkeleton count={7} />
      </div>
      <div className="mt-8 hidden sm:block">
        <GridSkeleton count={6} />
      </div>
      <div className="mt-8 sm:hidden">
        <RowsSkeleton lead="poster" rows={4} />
      </div>
    </PageSkeleton>
  );
}
