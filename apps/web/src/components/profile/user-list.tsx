import type { UserSummary } from '@rewatch/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Portrait } from '@/components/media/artwork';
import { fileSrc, profileHref } from '@/lib/media';

/** A list of people, each linking to their profile, with optional per-row actions. */
export function UserList({
  users,
  empty,
  action,
}: {
  users: UserSummary[];
  empty: ReactNode;
  action?: (user: UserSummary) => ReactNode;
}) {
  if (users.length === 0) return <p className="text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
      {users.map((user) => (
        <li key={user.id} className="flex items-center justify-between gap-4 px-4 py-3">
          <Link href={profileHref(user.username)} className="group flex min-w-0 items-center gap-3">
            <Portrait
              seed={user.id}
              name={user.displayName ?? user.username}
              src={fileSrc(user.avatarUrl)}
              size="sm"
            />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium group-hover:text-accent">
                {user.displayName ?? user.username}
              </span>
              <span className="block truncate text-sm text-subtle">@{user.username}</span>
            </span>
          </Link>
          {action ? <div className="shrink-0">{action(user)}</div> : null}
        </li>
      ))}
    </ul>
  );
}
