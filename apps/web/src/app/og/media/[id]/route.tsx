import { MediaOg, OG_CARD } from '@/lib/og/cards';
import { mediaPreview } from '@/lib/og/data';
import { printedLink } from '@/lib/share-card/read';
import { drawCard, PUBLIC_CARD_HEADERS } from '@/lib/share-card/respond';

/** The picture shown when a link to a film, series, season, episode, album or track is shared. */
export async function GET(_request: Request, { params }: RouteContext<'/og/media/[id]'>) {
  const data = await mediaPreview((await params).id);
  if (!data) return new Response('No such work', { status: 404 });
  return drawCard(<MediaOg data={data} link={printedLink('')} />, OG_CARD, PUBLIC_CARD_HEADERS);
}
