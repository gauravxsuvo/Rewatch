import 'server-only';
import { cookies, headers } from 'next/headers';
import { ApiError, readJson, toApiError } from './errors';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/**
 * Server-side API calls from Server Components / route handlers. Forwards the
 * viewer's cookies, request id and client IP so the API sees the same session
 * — and rate-limits the same client — as when the browser calls it directly.
 * (The API only honours `x-forwarded-for` from proxies listed in TRUST_PROXY.)
 */
export async function apiServer<T>(path: string, init: RequestInit = {}): Promise<T> {
  const cookieHeader = (await cookies()).toString();
  const incoming = await headers();
  const requestId = incoming.get('x-request-id');
  const forwardedFor = incoming.get('x-forwarded-for');
  let response: Response;
  try {
    response = await fetch(`${API_INTERNAL_URL}/v1${path}`, {
      cache: 'no-store',
      ...init,
      headers: {
        accept: 'application/json',
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
        ...(requestId ? { 'x-request-id': requestId } : {}),
        ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}),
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
