import { NextResponse, type NextRequest } from 'next/server';
import { ADDRESS_HEADERS, addressHeaders, apiBaseUrl } from '@/lib/api/edge';

/**
 * Browser → same-origin `/api/v1/*` → the API, so the session cookie stays first-party.
 *
 * This is a proxy rather than a `rewrites()` entry because a rewrite's destination is
 * fixed when the site is built, and one image has to run against whatever API the
 * platform points it at. It also lets us rebuild the headers that say who the visitor
 * is, instead of passing on what the browser claimed.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  for (const name of ADDRESS_HEADERS) headers.delete(name);
  for (const [name, value] of Object.entries(addressHeaders(request.headers))) {
    headers.set(name, value);
  }
  const path = request.nextUrl.pathname.replace(/^\/api/, '');
  return NextResponse.rewrite(new URL(`${path}${request.nextUrl.search}`, apiBaseUrl()), {
    request: { headers },
  });
}

export const config = { matcher: '/api/v1/:path*' };
