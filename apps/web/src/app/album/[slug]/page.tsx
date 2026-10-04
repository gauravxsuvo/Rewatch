import type { Metadata } from 'next';
import { MediaRoute, mediaMetadata, single } from '@/components/media/media-route';

export async function generateMetadata({ params }: PageProps<'/album/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  return mediaMetadata({ kind: 'album', slug });
}

export default async function AlbumPage({ params, searchParams }: PageProps<'/album/[slug]'>) {
  const { slug } = await params;
  const { cursor } = await searchParams;
  return <MediaRoute params={{ kind: 'album', slug }} cursor={single(cursor)} />;
}
