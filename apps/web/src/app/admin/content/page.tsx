import type { AdminContent, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { PagedList } from '@/components/admin/paged-list';
import { single } from '@/components/media/media-route';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';

export const metadata: Metadata = { title: 'Moderated content · Moderation' };

const STATES = ['hidden', 'removed'] as const;
const TYPES = [
  { value: 'review', label: 'Reviews' },
  { value: 'comment', label: 'Comments' },
  { value: 'list', label: 'Lists' },
  { value: 'discussion', label: 'Discussions' },
] as const;

export default async function ContentPage({ searchParams }: PageProps<'/admin/content'>) {
  const query = await searchParams;
  const state = STATES.find((value) => value === single(query.state));
  const type = TYPES.find((value) => value.value === single(query.type))?.value;

  const api = hrefWith('/admin/content', { state, type, limit: 20 });
  const initial = await apiServer<Page<AdminContent>>(api);
  const here = (changes: Record<string, string | undefined>) =>
    hrefWith('/admin/content', { state, type, ...changes });

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-2xl text-sm text-muted">
        Reviews, comments, lists and discussions that are hidden or removed right now, the most
        recent decision first. Open one to restore it.
      </p>
      <div className="flex flex-col gap-3">
        <FilterChips
          label="State"
          chips={[
            { label: 'Hidden or removed', href: here({ state: undefined }), active: !state },
            { label: 'Hidden', href: here({ state: 'hidden' }), active: state === 'hidden' },
            { label: 'Removed', href: here({ state: 'removed' }), active: state === 'removed' },
          ]}
        />
        <FilterChips
          label="Kind"
          chips={[
            { label: 'Everything', href: here({ type: undefined }), active: !type },
            ...TYPES.map((entry) => ({
              label: entry.label,
              href: here({ type: entry.value }),
              active: type === entry.value,
            })),
          ]}
        />
      </div>
      <PagedList
        kind="content"
        initial={initial}
        path={api}
        empty="Nothing is hidden or removed."
      />
    </div>
  );
}
