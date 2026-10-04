import type { Metadata } from 'next';
import { MediaRoute, mediaMetadata, single } from '@/components/media/media-route';

export async function generateMetadata({ params }: PageProps<'/film/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  return mediaMetadata({ kind: 'film', slug });
}

export default async function FilmPage({ params, searchParams }: PageProps<'/film/[slug]'>) {
  const { slug } = await params;
  const { cursor } = await searchParams;
  return <MediaRoute params={{ kind: 'film', slug }} cursor={single(cursor)} />;
}
