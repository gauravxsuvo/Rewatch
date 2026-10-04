import { ApiError, readJson, toApiError } from './errors';

/**
 * Browser-side API calls. Requests go to same-origin `/api/v1/*`, which Next.js
 * proxies to the API, so the session cookie is first-party and sent automatically.
 */
/** Uploads a file as the raw request body (its own Content-Type), e.g. an avatar. */
export async function apiUpload<T>(
  path: string,
  file: Blob,
  method: 'PUT' | 'POST' = 'PUT',
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        'content-type': file.type || 'application/octet-stream',
      },
      body: file,
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach Rewatch. Check your connection.');
  }
  const data = await readJson(response);
  if (!response.ok) throw toApiError(response.status, data);
  return data as T;
}

export async function apiClient<T>(
  path: string,
  init: Omit<RequestInit, 'body'> & { body?: unknown } = {},
): Promise<T> {
  const { body, headers, ...rest } = init;
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      ...rest,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach Rewatch. Check your connection.');
  }
  const data = await readJson(response);
  if (!response.ok) throw toApiError(response.status, data);
  return data as T;
}
