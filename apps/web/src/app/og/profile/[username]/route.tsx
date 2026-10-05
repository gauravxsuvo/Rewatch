import { ProfileOg, OG_CARD } from '@/lib/og/cards';
import { profilePreview } from '@/lib/og/data';
import { printedLink } from '@/lib/share-card/read';
import { drawCard, PUBLIC_CARD_HEADERS } from '@/lib/share-card/respond';

/** The picture shown when a link to a profile is shared. Made as nobody: only public things. */
export async function GET(_request: Request, { params }: RouteContext<'/og/profile/[username]'>) {
  const data = await profilePreview((await params).username);
  if (!data) return new Response('No such profile', { status: 404 });
  return drawCard(
    <ProfileOg data={data} link={printedLink(`/@${data.username}`)} />,
    OG_CARD,
    PUBLIC_CARD_HEADERS,
  );
}
