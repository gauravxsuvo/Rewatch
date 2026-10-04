import {
  CASE_SORTS,
  REPORT_ENTITY_TYPES,
  REPORT_REASONS,
  type Page,
  type ReportCase,
} from '@rewatch/contracts';
import type { Metadata } from 'next';
import { PagedList } from '@/components/admin/paged-list';
import { single } from '@/components/media/media-route';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { NOUN, REASON_LABEL } from '@/lib/moderation';

export const metadata: Metadata = { title: 'Reports · Moderation' };

const SORT_LABEL = { oldest: 'Waiting longest', most_reported: 'Most reported' } as const;

export default async function QueuePage({ searchParams }: PageProps<'/admin/reports'>) {
  const query = await searchParams;
  const sort = CASE_SORTS.find((value) => value === single(query.sort)) ?? 'oldest';
  const kind = REPORT_ENTITY_TYPES.find((value) => value === single(query.kind));
  const reason = REPORT_REASONS.find((value) => value === single(query.reason));

  const api = hrefWith('/admin/cases', { sort, entityType: kind, reason, limit: 20 });
  const initial = await apiServer<Page<ReportCase>>(api);
  const here = (changes: Record<string, string | undefined>) =>
    hrefWith('/admin/reports', {
      sort: sort === 'oldest' ? undefined : sort,
      kind,
      reason,
      ...changes,
    });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <FilterChips
          label="Order"
          chips={CASE_SORTS.map((value) => ({
            label: SORT_LABEL[value],
            href: here({ sort: value === 'oldest' ? undefined : value }),
            active: sort === value,
          }))}
        />
        <FilterChips
          scrollable
          label="Kind"
          chips={[
            { label: 'Everything', href: here({ kind: undefined }), active: !kind },
            ...REPORT_ENTITY_TYPES.map((value) => ({
              label:
                value === 'user'
                  ? 'Profiles'
                  : `${NOUN[value][0]!.toUpperCase()}${NOUN[value].slice(1)}s`,
              href: here({ kind: value }),
              active: kind === value,
            })),
          ]}
        />
        <FilterChips
          scrollable
          label="Reason"
          chips={[
            { label: 'Any reason', href: here({ reason: undefined }), active: !reason },
            ...REPORT_REASONS.map((value) => ({
              label: REASON_LABEL[value],
              href: here({ reason: value }),
              active: reason === value,
            })),
          ]}
        />
      </div>
      <PagedList
        kind="cases"
        initial={initial}
        path={api}
        empty="Nothing is waiting here. Reports show up as people send them."
      />
    </div>
  );
}
