import type { Favourites } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { profileMetadata } from '@/lib/og-meta';
import { FavouritesView } from '@/components/profile/favourites-view';
import { ProfileHeader } from '@/components/profile/profile-header';
import { ProfileTabs } from '@/components/profile/profile-tabs';
import { RecentDiary } from '@/components/profile/recent-diary';
import { apiServer } from '@/lib/api/server';
import { getProfile } from '@/lib/profiles';
import { getViewer } from '@/lib/session';

export async function generateMetadata({ params }: PageProps<'/u/[username]'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  const name = profile.displayName
    ? `${profile.displayName} (@${profile.username})`
    : `@${profile.username}`;
  return {
    ...profileMetadata(profile, name),
    alternates: { canonical: `/@${profile.username}` },
  };
}

export default async function ProfilePage({ params }: PageProps<'/u/[username]'>) {
  const { username } = await params;
  const [profile, viewer] = await Promise.all([
    getProfile(username),
    getViewer().catch(() => null),
  ]);
  const favourites = profile.access.favourites
    ? await apiServer<Favourites>(`/users/${profile.username}/favourites`)
    : null;
  const self = profile.relationship?.isSelf ?? false;

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileHeader profile={profile} signedIn={viewer !== null} />
      <div className="mt-10">
        <ProfileTabs profile={profile} active="profile" />
      </div>
      {profile.access.diary ? <RecentDiary username={profile.username} /> : null}
      <section aria-labelledby="favourites-heading" className="mt-14 border-t border-line pt-10">
        <h2 id="favourites-heading" className="mb-8 font-display text-3xl">
          Favourites
        </h2>
        {favourites ? (
          <FavouritesView favourites={favourites} self={self} />
        ) : (
          <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
            <p className="font-display text-2xl">
              {profile.relationship?.blocking
                ? 'You blocked this account'
                : 'This profile is private'}
            </p>
            <p className="mx-auto mt-2 max-w-sm text-muted">
              {profile.relationship?.blocking
                ? 'Unblock them from the menu to see their profile again.'
                : profile.isPrivate
                  ? 'Follow this account to see their favourites once they approve.'
                  : 'Their favourites are only visible to some people.'}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
