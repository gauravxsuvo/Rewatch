import 'server-only';
import { ImageResponse } from 'next/og';
import type { ReactElement } from 'react';
import { cardFonts } from './fonts';

/** Draws an element as a PNG in the site's typefaces. */
export async function drawCard(
  element: ReactElement,
  size: { width: number; height: number },
  headers: Record<string, string>,
): Promise<Response> {
  try {
    return new ImageResponse(element, { ...size, fonts: await cardFonts(), headers });
  } catch (error) {
    console.error('card failed', error);
    return new Response('Could not make the picture', { status: 500 });
  }
}

/**
 * For a picture made for the person asking: it depends on who that is, so only their own browser
 * may keep it, and only briefly. Never indexed.
 */
export const PRIVATE_CARD_HEADERS = {
  'cache-control': 'private, max-age=300',
  'x-robots-tag': 'noindex',
};

/**
 * For a link preview: it shows only what everyone may see, so other sites and a CDN may keep it for
 * an hour and serve a stale one for a day while a fresh one is drawn.
 */
export const PUBLIC_CARD_HEADERS = {
  'cache-control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
};
