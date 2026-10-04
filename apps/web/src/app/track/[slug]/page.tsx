import type { Metadata } from 'next';
import { MediaRoute, mediaMetadata, single } from '@/components/media/media-route';

export async function generateMetadata({ params }: PageProps<'/track/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  return mediaMetadata({ kind: 'track', slug });
}

export default async function TrackPage({ params, searchParams }: PageProps<'/track/[slug]'>) {
  const { slug } = await params;
  const { cursor } = await searchParams;
  return <MediaRoute params={{ kind: 'track', slug }} cursor={single(cursor)} />;
}
