import 'server-only';
import { cookies, headers } from 'next/headers';
import { APP_VERSION } from '@/lib/site';
import { addressHeaders, apiBaseUrl } from './edge';
import { ApiError, readJson, toApiError } from './errors';

/**
 * Server-side API calls from Server Components / route handlers. Forwards the
 * viewer's cookies, request id and client address, so the API sees the same session
 * and rate-limits the same client as when the browser calls it directly.
 * (How the address is believed is `lib/api/edge.ts`.)
 */
export async function apiServer<T>(path: string, init: RequestInit = {}): Promise<T> {
  return call<T>(path, init, true);
}

/**
 * The same call as nobody: no session is sent, so the answer is what any visitor, and any crawler,
 * is shown. For pictures that are fetched by other sites (link previews) and may be cached by them.
 */
export async function apiPublic<T>(path: string, init: RequestInit = {}): Promise<T> {
  return call<T>(path, init, false);
}

async function call<T>(path: string, init: RequestInit, withSession: boolean): Promise<T> {
  const cookieHeader = withSession ? (await cookies()).toString() : '';
  const incoming = await headers();
  const requestId = incoming.get('x-request-id');
  // Outside the try: a bad address is a setting to fix, not an API that is down.
  const base = apiBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${base}/v1${path}`, {
      cache: 'no-store',
      ...init,
      headers: {
        accept: 'application/json',
        // Say who is calling: a bare "node" is what bot filters at the edge look for.
        'user-agent': `Rewatch-Web/${APP_VERSION} (+https://rewatch.cc)`,
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
        ...(requestId ? { 'x-request-id': requestId } : {}),
        ...addressHeaders(incoming),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(503, 'unavailable', 'The Rewatch API is unreachable');
  }
  const data = await readJson(response);
  if (!response.ok) throw toApiError(response.status, data);
  return data as T;
}
