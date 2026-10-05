import type { Stats } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { profileMetadata } from '@/lib/og-meta';
import { single } from '@/components/media/media-route';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { StatsView } from '@/components/stats/stats-view';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { getProfile } from '@/lib/profiles';
import { parseCategory, parsePeriod, parseRank } from '@/lib/stats';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/stats'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return profileMetadata(profile, `Statistics for @${profile.username}`);
}

export default async function StatsPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/stats'>) {
  const { username } = await params;
  const query = await searchParams;
  const profile = await getProfile(username);

  const period = parsePeriod(single(query.period));
  const kind = parseCategory(single(query.kind));
  const rank = parseRank(single(query.rank));

  const api = new URLSearchParams({ period, rank });
  if (kind) api.set('kind', kind);
  const stats = await orNotFound(apiServer<Stats>(`/users/${profile.username}/stats?${api}`));

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Statistics" active="stats" />
      <div className="mt-8">
        <StatsView stats={stats} self={profile.relationship?.isSelf ?? false} />
      </div>
    </div>
  );
}
