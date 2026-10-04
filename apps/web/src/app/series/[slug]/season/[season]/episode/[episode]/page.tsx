import type { Metadata } from 'next';
import { MediaRoute, mediaMetadata, single } from '@/components/media/media-route';

export async function generateMetadata({
  params,
}: PageProps<'/series/[slug]/season/[season]/episode/[episode]'>): Promise<Metadata> {
  const { slug, season, episode } = await params;
  return mediaMetadata({ kind: 'series', slug, season, episode });
}

export default async function EpisodePage({
  params,
  searchParams,
}: PageProps<'/series/[slug]/season/[season]/episode/[episode]'>) {
  const { slug, season, episode } = await params;
  const { cursor } = await searchParams;
  return <MediaRoute params={{ kind: 'series', slug, season, episode }} cursor={single(cursor)} />;
}
