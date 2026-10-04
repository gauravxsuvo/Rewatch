import { HeadingSkeleton, PageSkeleton, RowsSkeleton } from '@/components/ui/page-skeletons';

export default function Loading() {
  return (
    <PageSkeleton width="3xl" top="pt-10 sm:pt-14">
      <HeadingSkeleton eyebrow />
      <div className="mt-10">
        <RowsSkeleton lead="avatar" rows={6} />
      </div>
    </PageSkeleton>
  );
}
