import type { AdminOverview, Page, ReportCase } from '@rewatch/contracts';
import Link from 'next/link';
import { CaseRow } from '@/components/admin/rows';
import { apiServer } from '@/lib/api/server';
import { formatRelative } from '@/lib/format';
import { NextArrow } from '@/components/ui/icons';

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl p-4 ring-1 ring-inset ring-line">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 font-display text-3xl tabular-nums">{value}</p>
      {hint ? <p className="mt-1 text-xs text-subtle">{hint}</p> : null}
    </div>
  );
}

export default async function AdminOverviewPage() {
  const [overview, queue] = await Promise.all([
    apiServer<AdminOverview>('/admin/overview'),
    apiServer<Page<ReportCase>>('/admin/cases?limit=5'),
  ]);
  return (
    <div className="flex flex-col gap-10">
      <section aria-label="Numbers" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="Waiting for a decision"
          value={overview.openCases.toLocaleString('en')}
          hint={`${overview.openReports.toLocaleString('en')} reports`}
        />
        <Stat
          label="Oldest waiting"
          value={overview.oldestOpenAt ? formatRelative(overview.oldestOpenAt) : 'None'}
        />
        <Stat label="Decisions this week" value={overview.actionsLast7Days.toLocaleString('en')} />
        <Stat
          label="Hidden · removed"
          value={`${overview.hiddenContent} · ${overview.removedContent}`}
          hint="reviews, comments, lists, discussions"
        />
        <Stat label="Suspended" value={overview.activeSuspensions.toLocaleString('en')} />
        <Stat label="Banned" value={overview.banned.toLocaleString('en')} />
      </section>

      <section aria-labelledby="next-heading">
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <h2 id="next-heading" className="font-display text-2xl">
            Next in the queue
          </h2>
          <Link href="/admin/reports" className="text-sm font-medium text-accent">
            The whole queue <NextArrow />
          </Link>
        </div>
        {queue.items.length === 0 ? (
          <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
            Nothing is waiting. Reports show up here as people send them.
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {queue.items.map((item) => (
              <li key={`${item.entityType}:${item.entityId}`}>
                <CaseRow item={item} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
