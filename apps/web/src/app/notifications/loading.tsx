import {
  ChipsSkeleton,
  HeadingSkeleton,
  PageSkeleton,
  RowsSkeleton,
} from '@/components/ui/page-skeletons';

export default function Loading() {
  return (
    <PageSkeleton width="3xl" top="pt-10 sm:pt-14">
      <HeadingSkeleton eyebrow />
      <ChipsSkeleton count={2} className="mt-8" />
      <div className="mt-8">
        <RowsSkeleton lead="avatar" rows={7} />
      </div>
    </PageSkeleton>
  );
}
