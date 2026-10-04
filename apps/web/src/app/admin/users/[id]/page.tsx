import type { AdminUserDetail, CaseDetail } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DecisionPanel } from '@/components/admin/decision-panel';
import { ActionRow, PersonPills } from '@/components/admin/rows';
import { Portrait } from '@/components/media/artwork';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { formatDate, formatRelative } from '@/lib/format';
import { fileSrc } from '@/lib/media';
import { getViewer } from '@/lib/session';
import { BackArrow, NextArrow } from '@/components/ui/icons';

export const metadata: Metadata = { title: 'A person · Moderation' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 text-sm">
      <dt className="w-36 shrink-0 text-subtle">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export default async function PersonPage({ params }: PageProps<'/admin/users/[id]'>) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [viewer, detail, profileCase] = await Promise.all([
    getViewer(),
    orNotFound(apiServer<AdminUserDetail>(`/admin/users/${id}`)),
    // The profile as a case: whether anyone has reported it and not been answered.
    apiServer<CaseDetail>(`/admin/cases/user/${id}`).catch(() => null),
  ]);
  const { user, counts, history } = detail;
  const role = viewer?.role ?? 'user';
  const openOnProfile = (profileCase?.reports ?? []).some((report) => report.status === 'open');
  const name = user.displayName ?? user.username;

  return (
    <div className="flex flex-col gap-10">
      <header>
        <p className="text-sm text-muted">
          <Link href="/admin/users" className="hover:text-fg">
            <BackArrow /> People
          </Link>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <Portrait seed={user.id} name={name} src={fileSrc(user.avatarUrl)} size="md" />
          <div className="min-w-0">
            <h2 className="font-display text-3xl leading-tight">@{user.username}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              {user.displayName ? <span>{user.displayName}</span> : null}
              <PersonPills user={user} />
              {user.status === 'active' || user.status === 'suspended' ? (
                <Link
                  href={`/@${user.username}`}
                  className="underline underline-offset-4 hover:text-fg"
                >
                  See the profile
                </Link>
              ) : null}
            </p>
          </div>
        </div>
      </header>

      <section aria-labelledby="decide-heading">
        <h2 id="decide-heading" className="mb-3 font-display text-2xl">
          Decide
        </h2>
        <DecisionPanel
          entityType="user"
          entityId={user.id}
          entityState="visible"
          openReports={openOnProfile}
          role={role}
          person={{
            status: user.status,
            role: user.role,
            suspended: user.suspendedUntil !== null,
          }}
        />
      </section>

      <section aria-labelledby="record-heading">
        <h2 id="record-heading" className="mb-3 font-display text-2xl">
          The record
        </h2>
        <dl className="flex flex-col gap-2 rounded-xl p-4 ring-1 ring-inset ring-line">
          <Fact label="Joined">{formatDate(user.createdAt)}</Fact>
          <Fact label="Last active">
            {user.lastActiveAt ? formatRelative(user.lastActiveAt) : 'never since signing up'}
          </Fact>
          <Fact label="Email">
            {user.email ?? <span className="text-subtle">Only admins see this.</span>}
            {user.email ? (
              <span className="ml-2 text-subtle">
                {user.emailVerified ? 'verified' : 'not verified'}
              </span>
            ) : null}
          </Fact>
          {user.deletionRequestedAt ? (
            <Fact label="Deletion">asked for {formatDate(user.deletionRequestedAt)}</Fact>
          ) : null}
          <Fact label="Wrote">
            {counts.reviews} reviews · {counts.comments} comments · {counts.lists} lists ·{' '}
            {counts.discussions} discussions
          </Fact>
          <Fact label="Reported">
            {counts.reportsAgainstOpen} open · {counts.reportsAgainstTotal} in all (about their
            things)
          </Fact>
          <Fact label="Has reported">{counts.reportsFiled} things</Fact>
          <Fact label="Decisions">{counts.actions} about them</Fact>
        </dl>
      </section>

      <section aria-labelledby="history-heading">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h2 id="history-heading" className="font-display text-2xl">
            What moderators did
          </h2>
          {counts.actions > history.length ? (
            <Link href={`/admin/log?target=${user.id}`} className="text-sm font-medium text-accent">
              All {counts.actions} <NextArrow />
            </Link>
          ) : null}
        </div>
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
