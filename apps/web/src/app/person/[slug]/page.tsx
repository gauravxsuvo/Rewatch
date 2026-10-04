import type { Metadata } from 'next';
import { single } from '@/components/media/media-route';
import { PersonRoute, personMetadata } from '@/components/people/person-route';

export async function generateMetadata({ params }: PageProps<'/person/[slug]'>): Promise<Metadata> {
  return personMetadata((await params).slug);
}

export default async function PersonPage({ params, searchParams }: PageProps<'/person/[slug]'>) {
  const { slug } = await params;
  const { role, cursor } = await searchParams;
  return <PersonRoute slug={slug} route="person" role={single(role)} cursor={single(cursor)} />;
}
