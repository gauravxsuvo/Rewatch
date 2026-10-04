import {
  ChipsSkeleton,
  HeadingSkeleton,
  PageSkeleton,
  ShelfSkeleton,
} from '@/components/ui/page-skeletons';

export default function Loading() {
  return (
    <PageSkeleton>
      <HeadingSkeleton />
      <ChipsSkeleton count={5} className="mt-8" />
      <ShelfSkeleton />
      <ShelfSkeleton />
    </PageSkeleton>
  );
}
