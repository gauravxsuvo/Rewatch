import { OG_CARD, PersonOg } from '@/lib/og/cards';
import { personPreview } from '@/lib/og/data';
import { printedLink } from '@/lib/share-card/read';
import { drawCard, PUBLIC_CARD_HEADERS } from '@/lib/share-card/respond';

/** The picture shown when a link to an actor, director, artist or band is shared. */
export async function GET(_request: Request, { params }: RouteContext<'/og/person/[slug]'>) {
  const data = await personPreview((await params).slug);
  if (!data) return new Response('No such person', { status: 404 });
  return drawCard(<PersonOg data={data} link={printedLink('')} />, OG_CARD, PUBLIC_CARD_HEADERS);
}
