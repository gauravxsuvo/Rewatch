'use client';

import type { FollowResult, Relationship } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { describeError } from '@/lib/forms';

/** Follow / Requested / Following (hover: Unfollow). The server decides the outcome. */
export function FollowButton({
  username,
  initial,
  signedIn,
}: {
  username: string;
  initial: Relationship['following'];
  signedIn: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  if (!signedIn) {
    return (
      <Button onClick={() => router.push(`/login?next=${encodeURIComponent(`/@${username}`)}`)}>
        Follow
      </Button>
    );
  }

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      if (state === 'none') {
        const result = await apiClient<FollowResult>(`/users/${username}/follow`, {
          method: 'POST',
        });
        setState(result.status);
      } else {
        await apiClient(`/users/${username}/follow`, { method: 'DELETE' });
        setState('none');
      }
      startTransition(() => router.refresh()); // counts and visible sections may change
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const label = state === 'accepted' ? 'Following' : state === 'pending' ? 'Requested' : 'Follow';
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant={state === 'none' ? 'primary' : 'secondary'}
        onClick={toggle}
        disabled={busy}
        aria-pressed={state !== 'none'}
        className="group min-w-28"
      >
        {state === 'none' ? (
          label
        ) : (
          <>
            <span className="group-hover:hidden">{label}</span>
            <span className="hidden group-hover:inline">
              {state === 'pending' ? 'Cancel request' : 'Unfollow'}
            </span>
          </>
        )}
      </Button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
