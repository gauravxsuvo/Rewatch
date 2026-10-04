import type { Metadata } from 'next';
import { single } from '@/components/media/media-route';
import { PersonRoute, personMetadata } from '@/components/people/person-route';

export async function generateMetadata({ params }: PageProps<'/artist/[slug]'>): Promise<Metadata> {
  return personMetadata((await params).slug);
}

export default async function ArtistPage({ params, searchParams }: PageProps<'/artist/[slug]'>) {
  const { slug } = await params;
  const { role, cursor } = await searchParams;
  return <PersonRoute slug={slug} route="artist" role={single(role)} cursor={single(cursor)} />;
}
