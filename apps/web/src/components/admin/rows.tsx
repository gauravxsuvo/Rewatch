import type {
  AdminContent,
  AdminUser,
  AuditEntry,
  EntityState,
  ModerationActionRecord,
  ReportCase,
} from '@rewatch/contracts';
import Link from 'next/link';
import { Portrait } from '@/components/media/artwork';
import { cn } from '@/lib/cn';
import { formatDate, formatRelative } from '@/lib/format';
import { fileSrc } from '@/lib/media';
import {
  ACTION_LABEL,
  adminUserHref,
  caseHref,
  NOUN,
  REASON_LABEL,
  STATE_LABEL,
} from '@/lib/moderation';

/** A small coloured word: where a thing stands, or a person's status or role. */
export function Pill({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'danger' | 'warning' | 'accent';
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        tone === 'neutral' && 'text-muted ring-line',
        tone === 'danger' && 'bg-danger/10 text-danger ring-danger/30',
        tone === 'warning' && 'bg-surface-2 text-fg ring-line-strong',
        tone === 'accent' && 'bg-accent/10 text-accent ring-accent/30',
      )}
    >
      {children}
    </span>
  );
}

export function StatePill({ state }: { state: EntityState }) {
  return (
    <Pill tone={state === 'removed' ? 'danger' : state === 'hidden' ? 'warning' : 'neutral'}>
      {STATE_LABEL[state]}
    </Pill>
  );
}

/** Account status and role as pills; ordinary active accounts show nothing. */
export function PersonPills({ user }: { user: AdminUser }) {
  return (
    <>
      {user.role !== 'user' ? <Pill tone="accent">{user.role}</Pill> : null}
      {user.status === 'banned' ? <Pill tone="danger">Banned</Pill> : null}
      {user.status === 'suspended' ? (
        <Pill tone="warning">
          Suspended{user.suspendedUntil ? ` until ${formatDate(user.suspendedUntil)}` : ''}
        </Pill>
      ) : null}
      {user.status === 'deactivated' ? <Pill>Deactivated</Pill> : null}
    </>
  );
}

/** A person: portrait, name, link to their record. */
export function PersonLink({ user }: { user: AdminUser | NonNullable<AdminUser> }) {
  const name = user.displayName ?? user.username;
  return (
    <span className="inline-flex items-center gap-2">
      <Portrait
        seed={user.id}
        name={name}
        src={fileSrc(user.avatarUrl)}
        size="sm"
        className="size-6! text-xs"
      />
      <Link href={adminUserHref(user.id)} className="font-medium hover:text-accent">
        @{user.username}
      </Link>
    </span>
  );
}

const row = 'block rounded-xl p-4 ring-1 ring-inset ring-line transition-colors hover:bg-surface-2';

/** One entry of the queue. */
export function CaseRow({ item }: { item: ReportCase }) {
  return (
    <Link href={caseHref(item.entityType, item.entityId)} className={row}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{item.label}</span>
        <Pill tone="accent">
          {item.reportCount} {item.reportCount === 1 ? 'report' : 'reports'}
        </Pill>
        {item.entityState !== 'visible' ? <StatePill state={item.entityState} /> : null}
        <span className="text-xs text-subtle">{NOUN[item.entityType]}</span>
      </div>
      {item.excerpt ? (
        <p className="mt-1 line-clamp-2 break-words text-sm text-muted">{item.excerpt}</p>
      ) : null}
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">
        <span>{item.reasons.map((r) => `${REASON_LABEL[r.reason]} ×${r.count}`).join(' · ')}</span>
        <span aria-hidden>·</span>
        <span>waiting since {formatRelative(item.firstReportedAt)}</span>
        {item.owner ? (
          <>
            <span aria-hidden>·</span>
            <span>by @{item.owner.username}</span>
          </>
        ) : null}
      </p>
    </Link>
  );
}

/** One thing that is hidden or removed. */
export function ContentRow({ item }: { item: AdminContent }) {
  return (
    <Link href={caseHref(item.kind, item.id)} className={row}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{item.label}</span>
        <StatePill state={item.state} />
        {item.owner ? <span className="text-xs text-subtle">by @{item.owner.username}</span> : null}
      </div>
      {item.body ? (
        <p className="mt-1 line-clamp-2 break-words text-sm text-muted">{item.body}</p>
      ) : null}
    </Link>
  );
}

/** One entry of the decision log. */
export function ActionRow({ item }: { item: ModerationActionRecord }) {
  return (
    <div className="rounded-xl p-4 ring-1 ring-inset ring-line">
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
        <span className="font-medium">
          {item.moderator ? `@${item.moderator.username}` : 'A moderator who has left'}
        </span>
        <span>{ACTION_LABEL[item.action].toLowerCase()}</span>
        <Link
          href={caseHref(item.entityType, item.entityId)}
          className="font-medium hover:text-accent"
        >
          {item.subject.label}
        </Link>
        {item.target && item.entityType !== 'user' ? (
          <span className="text-muted">
            by{' '}
            <Link href={adminUserHref(item.target.id)} className="hover:text-fg">
              @{item.target.username}
            </Link>
          </span>
        ) : null}
        {item.expiresAt ? (
          <span className="text-muted">until {formatDate(item.expiresAt)}</span>
        ) : null}
      </p>
      {item.category ? (
        <p className="mt-1 text-xs text-subtle">{REASON_LABEL[item.category]}</p>
      ) : null}
      {item.message ? (
        <p className="mt-2 whitespace-pre-line text-sm">
          <span className="text-subtle">Told them: </span>
          {item.message}
        </p>
      ) : null}
      {item.note ? (
        <p className="mt-1 whitespace-pre-line text-sm text-muted">
          <span className="text-subtle">Note: </span>
          {item.note}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-subtle">
        <time dateTime={item.createdAt} suppressHydrationWarning>
          {formatRelative(item.createdAt)}
        </time>
      </p>
    </div>
  );
}

export function UserRow({ item }: { item: AdminUser }) {
  return (
    <Link href={adminUserHref(item.id)} className={cn(row, 'flex flex-wrap items-center gap-3')}>
      <Portrait
        seed={item.id}
        name={item.displayName ?? item.username}
        src={fileSrc(item.avatarUrl)}
        size="sm"
      />
      <span className="font-medium">@{item.username}</span>
      {item.displayName ? <span className="text-sm text-muted">{item.displayName}</span> : null}
      <span className="ml-auto flex flex-wrap items-center gap-1.5">
        <PersonPills user={item} />
      </span>
    </Link>
  );
}

export function AuditRow({ item }: { item: AuditEntry }) {
  return (
    <div className="rounded-xl p-4 ring-1 ring-inset ring-line">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <code className="font-mono text-[13px]">{item.action}</code>
        {item.actor ? <span className="text-muted">by @{item.actor.username}</span> : null}
        {item.entityType ? (
          <span className="text-subtle">
            {item.entityType} {item.entityId?.slice(0, 8)}
          </span>
        ) : null}
        {item.ip ? <span className="text-subtle">{item.ip}</span> : null}
      </p>
      {Object.keys(item.metadata).length > 0 ? (
        <p className="mt-1 break-all font-mono text-xs text-subtle">
          {JSON.stringify(item.metadata)}
        </p>
      ) : null}
      <p className="mt-1 text-xs text-subtle">
        <time dateTime={item.createdAt} suppressHydrationWarning>
          {formatRelative(item.createdAt)}
        </time>
      </p>
    </div>
  );
}
