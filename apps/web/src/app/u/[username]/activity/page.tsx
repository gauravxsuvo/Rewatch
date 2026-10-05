import type { Activity, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { profileMetadata } from '@/lib/og-meta';
import { ActivityFeed } from '@/components/activity/activity-feed';
import { ActivityFilterBar } from '@/components/activity/filter-bar';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { activityQuery, parseFilters } from '@/lib/activity';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { profileHref } from '@/lib/media';
import { getProfile } from '@/lib/profiles';
import { getViewer } from '@/lib/session';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/activity'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return profileMetadata(profile, `Activity by @${profile.username}`);
}

export default async function ActivityPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/activity'>) {
  const { username } = await params;
  const filters = parseFilters(await searchParams);
  const profile = await getProfile(username);
  const [viewer, initial] = await Promise.all([
    getViewer().catch(() => null),
    orNotFound(
      apiServer<Page<Activity>>(`/users/${profile.username}/activity?${activityQuery(filters)}`),
    ),
  ]);
  const self = profile.relationship?.isSelf ?? false;
  const filtered = Boolean(filters.type || filters.kind);

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Activity" active="activity" />
      <div className="mt-8">
        <ActivityFilterBar base={profileHref(profile.username, 'activity')} filters={filters} />
      </div>
      <div className="mt-10">
        <ActivityFeed
          initial={initial}
          source={{ of: 'user', username: profile.username }}
          filters={filters}
          viewerId={viewer?.id ?? null}
          empty={
            <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
              {filtered
                ? 'No activity of this kind.'
                : self
                  ? 'Nothing yet. What you log, rate, review and list shows up here.'
                  : 'No activity to show.'}
            </p>
          }
        />
      </div>
    </div>
  );
}
