import type { AuditEntry, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PagedList } from '@/components/admin/paged-list';
import { single } from '@/components/media/media-route';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { getViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Audit trail · Moderation' };

const PREFIXES = [
  { value: 'moderation.', label: 'Decisions' },
  { value: 'auth.', label: 'Sign-ins and sessions' },
  { value: 'account.', label: 'Account changes' },
  { value: 'admin.', label: 'Staff changes' },
] as const;

export default async function AuditPage({ searchParams }: PageProps<'/admin/audit'>) {
  // Admins only: the trail holds addresses and every account event.
  if ((await getViewer())?.role !== 'admin') notFound();
  const query = await searchParams;
  const action = PREFIXES.find((entry) => entry.value === single(query.action))?.value;

  const api = hrefWith('/admin/audit', { action, limit: 30 });
  const initial = await apiServer<Page<AuditEntry>>(api);

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-2xl text-sm text-muted">
        The raw trail of security-relevant events, with the address each came from. Only admins can
        read it.
      </p>
      <FilterChips
        label="Kind of event"
        chips={[
          { label: 'Everything', href: '/admin/audit', active: !action },
          ...PREFIXES.map((entry) => ({
            label: entry.label,
            href: hrefWith('/admin/audit', { action: entry.value }),
            active: action === entry.value,
          })),
        ]}
      />
      <PagedList kind="audit" initial={initial} path={api} empty="Nothing recorded yet." />
    </div>
  );
}
