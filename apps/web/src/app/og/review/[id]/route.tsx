import { OG_CARD, ReviewOg } from '@/lib/og/cards';
import { reviewPreview } from '@/lib/og/data';
import { drawCard, PUBLIC_CARD_HEADERS } from '@/lib/share-card/respond';

/**
 * The picture shown when a link to a review is shared: the work, the stars, the start of the
 * review and who wrote it, over their own banner. Made as nobody: a review with spoilers shows no
 * text, and one that is not public gives no picture.
 */
export async function GET(_request: Request, { params }: RouteContext<'/og/review/[id]'>) {
  const data = await reviewPreview((await params).id);
  if (!data) return new Response('No such review', { status: 404 });
  return drawCard(<ReviewOg data={data} />, OG_CARD, PUBLIC_CARD_HEADERS);
}
