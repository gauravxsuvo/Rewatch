import type { Metadata } from 'next';
import { MediaRoute, mediaMetadata, single } from '@/components/media/media-route';

export async function generateMetadata({ params }: PageProps<'/series/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  return mediaMetadata({ kind: 'series', slug });
}

export default async function SeriesPage({ params, searchParams }: PageProps<'/series/[slug]'>) {
  const { slug } = await params;
  const { cursor } = await searchParams;
  return <MediaRoute params={{ kind: 'series', slug }} cursor={single(cursor)} />;
}
