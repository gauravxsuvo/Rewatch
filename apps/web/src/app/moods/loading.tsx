import { HeadingSkeleton, PageSkeleton, TilesSkeleton } from '@/components/ui/page-skeletons';

export default function Loading() {
  return (
    <PageSkeleton>
      <HeadingSkeleton />
      <div className="mt-10">
        <TilesSkeleton count={9} />
      </div>
    </PageSkeleton>
  );
}
