import 'server-only';
import { ApiError } from '@/lib/api/errors';
import { SITE_URL } from '@/lib/site';

/** Reads one thing the person may see; anything else (hidden, not found, down) is just absent. */
export async function optional<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

/** The site's address as it is printed on a picture: `rewatch.cc/@maya`. */
export const printedLink = (path: string) => `${new URL(SITE_URL).host}${path}`;
