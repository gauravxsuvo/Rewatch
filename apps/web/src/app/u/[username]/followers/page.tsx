import type { Metadata } from 'next';
import { single } from '@/components/media/media-route';
import { Connections, connectionsMetadata } from '@/components/profile/connections';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/followers'>): Promise<Metadata> {
  return connectionsMetadata((await params).username, 'followers');
}

export default async function FollowersPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/followers'>) {
  const { username } = await params;
  const { cursor } = await searchParams;
  return <Connections username={username} section="followers" cursor={single(cursor)} />;
}
