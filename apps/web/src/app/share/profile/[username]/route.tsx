import type { NextRequest } from 'next/server';
import { ShareCard } from '@/lib/share-card/card';
import { loadCardData } from '@/lib/share-card/data';
import { drawCard, PRIVATE_CARD_HEADERS } from '@/lib/share-card/respond';
import { parseLook, SHARE_CARD } from '@/lib/share';

/**
 * `/share/profile/maya?look=night`: the profile as a 9:16 picture for Stories and Status. It only
 * holds what the person asking may already see on the profile.
 */
export async function GET(
  request: NextRequest,
  { params }: RouteContext<'/share/profile/[username]'>,
) {
  const { username } = await params;
  const look = parseLook(request.nextUrl.searchParams.get('look'));
  const data = await loadCardData(username);
  if (!data) return new Response('No such profile', { status: 404 });
  return drawCard(<ShareCard data={data} look={look} />, SHARE_CARD, PRIVATE_CARD_HEADERS);
}
