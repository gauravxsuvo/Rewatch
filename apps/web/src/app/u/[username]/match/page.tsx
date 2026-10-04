import type { TasteMatch } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { MatchView } from '@/components/taste/match-view';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { getProfile } from '@/lib/profiles';
import { requireViewer } from '@/lib/session';
import { matchHref, tasteHref } from '@/lib/taste';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/match'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return { title: `Taste match with @${profile.username}`, robots: { index: false } };
}

export default async function MatchPage({ params }: PageProps<'/u/[username]/match'>) {
  const { username } = await params;
  await requireViewer(matchHref(username.toLowerCase()));
  const profile = await getProfile(username);
  // Comparing yourself with yourself says nothing: your own taste is the Taste page.
  if (profile.relationship?.isSelf) redirect(tasteHref(profile.username));
  const match = await orNotFound(apiServer<TasteMatch>(`/taste/match/${profile.username}`));

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Taste match" active="taste" />
      <div className="mt-8">
        <MatchView match={match} />
      </div>
    </div>
  );
}
