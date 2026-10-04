import type { Metadata } from 'next';
import { single } from '@/components/media/media-route';
import { Connections, connectionsMetadata } from '@/components/profile/connections';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/following'>): Promise<Metadata> {
  return connectionsMetadata((await params).username, 'following');
}

export default async function FollowingPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/following'>) {
  const { username } = await params;
  const { cursor } = await searchParams;
  return <Connections username={username} section="following" cursor={single(cursor)} />;
}
