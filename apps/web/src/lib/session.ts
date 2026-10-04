import 'server-only';
import type { Me } from '@rewatch/contracts';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { apiServer } from './api/server';
import { ApiError } from './api/errors';
import { safeNextPath } from './redirect';

/**
 * The signed-in account for this request, or null. Deduplicated per render, so
 * the header and the page share one API call. Display convenience only — the
 * API authorises every action itself.
 */
export const getViewer = cache(async (): Promise<Me | null> => {
  try {
    return await apiServer<Me>('/me');
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
});

/** For signed-in-only pages: redirects to log in, then back here. */
export async function requireViewer(returnTo: string): Promise<Me> {
  const viewer = await getViewer();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(safeNextPath(returnTo))}`);
  return viewer;
}

/** For pages that make no sense when signed in (log in, sign up). */
export async function redirectIfSignedIn(to = '/'): Promise<void> {
  if (await getViewer()) redirect(safeNextPath(to));
}
