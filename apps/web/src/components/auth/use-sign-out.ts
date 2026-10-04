'use client';

import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api/client';

/** Returns a function that ends the session and goes back to the front page. */
export function useSignOut() {
  const router = useRouter();

  return async function signOut() {
    try {
      await apiClient('/auth/logout', { method: 'POST' });
    } catch {
      // Already signed out (expired session): fall through to refresh either way.
    }
    router.replace('/');
    router.refresh();
  };
}
