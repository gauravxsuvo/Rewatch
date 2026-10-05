import { OG_CARD, SiteOg } from '@/lib/og/cards';
import { drawCard, PUBLIC_CARD_HEADERS } from '@/lib/share-card/respond';

/** The picture shown when any other link to Rewatch is shared. */
export async function GET() {
  return drawCard(<SiteOg />, OG_CARD, PUBLIC_CARD_HEADERS);
}
