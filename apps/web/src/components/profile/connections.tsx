import { profileMetadata } from '@/lib/og-meta';
import type { Page, UserSummary } from '@rewatch/contracts';
import Link from 'next/link';
import { UserList } from './user-list';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { cn } from '@/lib/cn';
import { profileHref } from '@/lib/media';
import { getProfile } from '@/lib/profiles';
import { BackArrow, NextArrow } from '@/components/ui/icons';

/** Followers / following of a profile (shared by both routes). */
export async function Connections({
  username,
  section,
  cursor,
}: {
  username: string;
  section: 'followers' | 'following';
  cursor?: string;
}) {
  const profile = await getProfile(username);
  const query = new URLSearchParams({ limit: '50' });
  if (cursor) query.set('cursor', cursor);
  const page = await orNotFound(
    apiServer<Page<UserSummary>>(`/users/${profile.username}/${section}?${query}`),
  );

  return (
    <div className="mx-auto w-full max-w-2xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <Link href={profileHref(profile.username)} className="text-sm text-muted hover:text-fg">
        <BackArrow /> {profile.displayName ?? `@${profile.username}`}
      </Link>
      <nav aria-label="Connections" className="mt-6 flex gap-6 border-b border-line">
        {(['followers', 'following'] as const).map((tab) => (
          <Link
            key={tab}
            href={profileHref(profile.username, tab)}
            aria-current={tab === section ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 pb-3 text-sm font-medium capitalize transition-colors',
              tab === section
                ? 'border-accent text-fg'
                : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {tab}
          </Link>
        ))}
      </nav>
      <div className="mt-8">
        <UserList
          users={page.items}
          empty={section === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
        />
        {page.nextCursor ? (
          <Link
            href={`${profileHref(profile.username, section)}?cursor=${encodeURIComponent(page.nextCursor)}`}
            className="mt-8 inline-block text-sm font-medium text-muted hover:text-fg"
          >
            More <NextArrow />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

export async function connectionsMetadata(username: string, section: 'followers' | 'following') {
  const profile = await getProfile(username);
  return profileMetadata(
    profile,
    `${section === 'followers' ? 'Followers of' : 'Followed by'} @${profile.username}`,
  );
}
