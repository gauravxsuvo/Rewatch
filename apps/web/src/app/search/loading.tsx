import {
  HeadingSkeleton,
  PageSkeleton,
  RowsSkeleton,
  TabsSkeleton,
} from '@/components/ui/page-skeletons';
import { Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return (
    <PageSkeleton>
      <HeadingSkeleton />
      <Skeleton className="mt-5 h-12 w-full max-w-xl rounded-full" />
      <div className="mt-8">
        <TabsSkeleton count={6} />
      </div>
      <div className="mt-8">
        <RowsSkeleton lead="poster" rows={5} />
      </div>
    </PageSkeleton>
  );
}
