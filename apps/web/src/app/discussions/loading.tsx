import {
  ChipsSkeleton,
  HeadingSkeleton,
  PageSkeleton,
  RowsSkeleton,
} from '@/components/ui/page-skeletons';

export default function Loading() {
  return (
    <PageSkeleton width="4xl">
      <HeadingSkeleton />
      <ChipsSkeleton count={5} className="mt-8" />
      <div className="mt-8">
        <RowsSkeleton lead="none" rows={7} />
      </div>
    </PageSkeleton>
  );
}
