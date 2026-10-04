import type { Metadata } from 'next';
import { MediaRoute, mediaMetadata, single } from '@/components/media/media-route';

export async function generateMetadata({
  params,
}: PageProps<'/series/[slug]/season/[season]'>): Promise<Metadata> {
  const { slug, season } = await params;
  return mediaMetadata({ kind: 'series', slug, season });
}

export default async function SeasonPage({
  params,
  searchParams,
}: PageProps<'/series/[slug]/season/[season]'>) {
  const { slug, season } = await params;
  const { cursor } = await searchParams;
  return <MediaRoute params={{ kind: 'series', slug, season }} cursor={single(cursor)} />;
}
