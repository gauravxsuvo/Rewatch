import { RowsSkeleton } from '@/components/ui/page-skeletons';

/** Inside the moderation layout, which already draws the title and the tabs. */
export default function Loading() {
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        Loading
      </span>
      <RowsSkeleton lead="none" rows={6} />
    </div>
  );
}
