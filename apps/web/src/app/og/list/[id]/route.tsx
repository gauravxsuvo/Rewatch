import { ListOg, OG_CARD } from '@/lib/og/cards';
import { listPreview } from '@/lib/og/data';
import { printedLink } from '@/lib/share-card/read';
import { drawCard, PUBLIC_CARD_HEADERS } from '@/lib/share-card/respond';

/** The picture shown when a link to a list is shared. Only lists anyone may open have one. */
export async function GET(_request: Request, { params }: RouteContext<'/og/list/[id]'>) {
  const data = await listPreview((await params).id);
  if (!data) return new Response('No such list', { status: 404 });
  return drawCard(<ListOg data={data} link={printedLink('')} />, OG_CARD, PUBLIC_CARD_HEADERS);
}
