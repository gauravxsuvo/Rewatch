import { FormSkeleton } from '@/components/ui/page-skeletons';

/** Inside the settings layout, which already draws the title and the tabs. */
export default function Loading() {
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        Loading
      </span>
      <FormSkeleton fields={4} />
    </div>
  );
}
