import {
  ChipsSkeleton,
  GridSkeleton,
  HeadingSkeleton,
  PageSkeleton,
} from '@/components/ui/page-skeletons';

export default function Loading() {
  return (
    <PageSkeleton top="pt-10 sm:pt-14">
      <HeadingSkeleton eyebrow />
      <ChipsSkeleton count={6} className="mt-8" />
      <div className="mt-10">
        <GridSkeleton count={12} />
      </div>
    </PageSkeleton>
  );
}
