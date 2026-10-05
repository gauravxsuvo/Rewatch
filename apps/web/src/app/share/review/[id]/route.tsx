import type { NextRequest } from 'next/server';
import { loadReviewCard } from '@/lib/share-card/review';
import { ReviewShareCard } from '@/lib/share-card/review-card';
import { drawCard, PRIVATE_CARD_HEADERS } from '@/lib/share-card/respond';
import { parseLook, SHARE_CARD } from '@/lib/share';

/**
 * `/share/review/<id>?look=night`: a review as a 9:16 picture for Stories and Status. A review
 * with spoilers never prints its text, and one the person asking may not read is a 404.
 */
export async function GET(request: NextRequest, { params }: RouteContext<'/share/review/[id]'>) {
  const { id } = await params;
  const look = parseLook(request.nextUrl.searchParams.get('look'));
  const data = await loadReviewCard(id);
  if (!data) return new Response('No such review', { status: 404 });
  return drawCard(<ReviewShareCard data={data} look={look} />, SHARE_CARD, PRIVATE_CARD_HEADERS);
}
