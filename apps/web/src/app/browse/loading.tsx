import { GridSkeleton } from '@/components/media/skeletons';

export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <div className="h-12 w-48 animate-pulse rounded-md bg-surface-2" />
      <div className="mt-24">
        <GridSkeleton />
      </div>
    </div>
  );
}
