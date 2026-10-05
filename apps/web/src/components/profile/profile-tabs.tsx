import type { Profile } from '@rewatch/contracts';
import Link from 'next/link';
import { Portrait } from '@/components/media/artwork';
import { cn } from '@/lib/cn';
import { fileSrc, profileHref, type ProfileSection } from '@/lib/media';

type Tab =
  | 'profile'
  | Extract<
      ProfileSection,
      | 'activity'
      | 'diary'
      | 'ratings'
      | 'backlog'
      | 'reviews'
      | 'lists'
      | 'stats'
      | 'taste'
      | 'socials'
    >;

const LABEL: Record<Tab, string> = {
  profile: 'Profile',
  activity: 'Activity',
  diary: 'Diary',
  ratings: 'Ratings',
  reviews: 'Reviews',
  lists: 'Lists',
  backlog: 'Backlog',
  stats: 'Stats',
  taste: 'Taste',
  socials: 'Socials',
};

/** Profile, Activity, Diary, Ratings, Reviews, Lists, Backlog, Stats, Taste, Socials: only the sections this viewer may open. */
export function ProfileTabs({ profile, active }: { profile: Profile; active: Tab }) {
  const tabs: Tab[] = [
    'profile',
    ...(profile.access.activity ? (['activity'] as const) : []),
    ...(profile.access.diary ? (['diary'] as const) : []),
    ...(profile.access.ratings ? (['ratings'] as const) : []),
    ...(profile.access.details ? (['reviews', 'lists'] as const) : []),
    ...(profile.access.backlog ? (['backlog'] as const) : []),
    // Statistics follow the diary setting (ADR-049).
    ...(profile.access.diary ? (['stats'] as const) : []),
    // Taste is read from the diary and the ratings (ADR-057): it needs both.
    ...(profile.access.diary && profile.access.ratings ? (['taste'] as const) : []),
    // Socials sit with the profile's details; their owner always sees the tab, to add some.
    ...(profile.access.details && (profile.socials.length > 0 || profile.relationship?.isSelf)
      ? (['socials'] as const)
      : []),
  ];
  if (tabs.length === 1) return null;
  return (
    <nav aria-label="Profile sections" className="flex gap-6 overflow-x-auto border-b border-line">
      {tabs.map((tab) => (
        <Link
          key={tab}
          href={
            tab === 'profile' ? profileHref(profile.username) : profileHref(profile.username, tab)
          }
          aria-current={tab === active ? 'page' : undefined}
          className={cn(
            '-mb-px whitespace-nowrap border-b-2 pb-3 text-sm font-medium transition-colors',
            tab === active
              ? 'border-accent text-fg'
              : 'border-transparent text-muted hover:text-fg',
          )}
        >
          {LABEL[tab]}
        </Link>
      ))}
    </nav>
  );
}

/** Title block for the pages under a profile (diary, ratings, backlog). */
export function ProfileSubHeader({
  profile,
  title,
  active,
}: {
  profile: Profile;
  title: string;
  active: Tab;
}) {
  return (
    <header>
      <div className="flex items-center gap-4">
        <Link href={profileHref(profile.username)} aria-label={`@${profile.username}'s profile`}>
          <Portrait
            seed={profile.id}
            name={profile.displayName ?? profile.username}
            src={fileSrc(profile.avatarUrl)}
            size="md"
          />
        </Link>
        <div className="min-w-0">
          <p className="truncate text-sm text-muted">
            <Link href={profileHref(profile.username)} className="hover:text-fg">
              {profile.displayName ?? `@${profile.username}`}
            </Link>
            {profile.displayName ? (
              <span className="text-subtle"> · @{profile.username}</span>
            ) : null}
          </p>
          <h1 className="font-display text-4xl leading-tight sm:text-5xl">{title}</h1>
        </div>
      </div>
      <div className="mt-8">
        <ProfileTabs profile={profile} active={active} />
      </div>
    </header>
  );
}
