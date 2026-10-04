import { HeadingSkeleton, PageSkeleton, TilesSkeleton } from '@/components/ui/page-skeletons';

export default function Loading() {
  return (
    <PageSkeleton width="5xl" top="pt-10 sm:pt-14">
      <HeadingSkeleton />
      <div className="mt-10">
        <TilesSkeleton count={6} />
      </div>
    </PageSkeleton>
  );
}
