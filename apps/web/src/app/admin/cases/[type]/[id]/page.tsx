import { REPORT_ENTITY_TYPES, type CaseDetail } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DecisionPanel } from '@/components/admin/decision-panel';
import { ActionRow, PersonPills, Pill, StatePill } from '@/components/admin/rows';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { formatDate, formatRelative } from '@/lib/format';
import { adminUserHref, NOUN, REASON_LABEL, safePath } from '@/lib/moderation';
import { getViewer } from '@/lib/session';
import { BackArrow } from '@/components/ui/icons';

export const metadata: Metadata = { title: 'A case · Moderation' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CasePage({ params }: PageProps<'/admin/cases/[type]/[id]'>) {
  const { type, id } = await params;
  const entityType = REPORT_ENTITY_TYPES.find((value) => value === type);
  if (!entityType || !UUID.test(id)) notFound();
  const [viewer, detail] = await Promise.all([
    getViewer(),
    orNotFound(apiServer<CaseDetail>(`/admin/cases/${entityType}/${id}`)),
  ]);
  const role = viewer?.role ?? 'user';
  const { content, owner, reports, history } = detail;
  const open = reports.filter((report) => report.status === 'open');
  const path = safePath(content?.path);

  return (
    <div className="flex flex-col gap-10">
      <header>
        <p className="text-sm text-muted">
          <Link href="/admin/reports" className="hover:text-fg">
            <BackArrow /> The queue
          </Link>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h2 className="font-display text-3xl leading-tight">
            {content?.label ?? `A ${NOUN[entityType]} that no longer exists`}
          </h2>
          <StatePill state={detail.entityState} />
          {open.length > 0 ? (
            <Pill tone="accent">
              {open.length} open {open.length === 1 ? 'report' : 'reports'}
            </Pill>
          ) : null}
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          {owner ? (
            <>
              <span>
                {entityType === 'user' ? 'The person:' : 'By'}{' '}
                <Link
                  href={adminUserHref(owner.id)}
                  className="font-medium text-fg hover:text-accent"
                >
                  @{owner.username}
                </Link>
              </span>
              <PersonPills user={owner} />
            </>
          ) : (
            <span>Its author’s account is gone.</span>
          )}
          {content && path && detail.entityState === 'visible' ? (
            <Link href={path} className="underline underline-offset-4 hover:text-fg">
              See it on the site
            </Link>
          ) : null}
        </p>
      </header>

      <section aria-labelledby="decide-heading">
        <h2 id="decide-heading" className="mb-3 font-display text-2xl">
          Decide
        </h2>
        <DecisionPanel
          entityType={entityType}
          entityId={id}
          entityState={detail.entityState}
          openReports={open.length > 0}
          role={role}
          person={
            entityType === 'user' && owner
              ? {
                  status: owner.status,
                  role: owner.role,
                  suspended: owner.suspendedUntil !== null,
                }
              : undefined
          }
        />
        {entityType !== 'user' && owner ? (
          <p className="mt-4 text-sm text-muted">
            About the person rather than this {NOUN[entityType]}?{' '}
            <Link
              href={adminUserHref(owner.id)}
              className="font-medium text-accent underline underline-offset-4"
            >
              Open @{owner.username}
            </Link>
          </p>
        ) : null}
      </section>

      {content ? (
        <section aria-labelledby="now-heading">
          <h2 id="now-heading" className="mb-3 font-display text-2xl">
            As it is now
          </h2>
          <div className="rounded-xl p-4 ring-1 ring-inset ring-line">
            {content.body ? (
              <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                {content.body}
              </p>
            ) : (
              <p className="text-sm italic text-subtle">
                {content.deleted ? 'Its author deleted it: the text is gone.' : 'No text.'}
              </p>
            )}
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
              {Object.entries(content.details).map(([name, value]) => (
                <div key={name} className="flex gap-2">
                  <dt className="text-subtle">{name}</dt>
                  <dd className="min-w-0 truncate">{value === null ? 'none' : String(value)}</dd>
                </div>
              ))}
              <div className="flex gap-2">
                <dt className="text-subtle">written</dt>
                <dd>{formatDate(content.createdAt)}</dd>
              </div>
            </dl>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="reports-heading">
        <h2 id="reports-heading" className="mb-3 font-display text-2xl">
          Reports <span className="text-base text-subtle">{reports.length}</span>
        </h2>
        {reports.length === 0 ? (
          <p className="text-sm text-muted">Nobody has reported this.</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {reports.map((report) => (
              <li key={report.id} className="rounded-xl p-4 ring-1 ring-inset ring-line">
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="font-medium">{REASON_LABEL[report.reason]}</span>
                  <span className="text-muted">
                    {report.reporter
                      ? `from @${report.reporter.username}`
                      : 'from someone whose account is gone'}
                  </span>
                  <Pill tone={report.status === 'open' ? 'accent' : 'neutral'}>
                    {report.status === 'open'
                      ? 'Open'
                      : report.status === 'actioned'
                        ? 'Acted on'
                        : 'Dismissed'}
                  </Pill>
                  <time
                    className="text-xs text-subtle"
                    dateTime={report.createdAt}
                    suppressHydrationWarning
                  >
                    {formatRelative(report.createdAt)}
                  </time>
                </p>
                {report.details ? (
                  <p className="mt-2 whitespace-pre-line text-sm">{report.details}</p>
                ) : null}
                {typeof report.snapshot.body === 'string' ? (
                  <details className="mt-2 text-sm">
                    <summary className="cursor-pointer text-muted hover:text-fg">
                      What they saw when they reported
                    </summary>
                    <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-surface-2 p-3">
                      {report.snapshot.body}
                    </p>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-3 font-display text-2xl">
          What moderators did <span className="text-base text-subtle">{history.length}</span>
        </h2>
        {history.length === 0 ? (
          <p className="text-sm text-muted">Nothing yet.</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {history.map((entry) => (
              <li key={entry.id}>
                <ActionRow item={entry} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
