'use client';

import type { UserSummary } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { UserList } from '@/components/profile/user-list';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { describeError } from '@/lib/forms';

type Mode = 'requests' | 'blocks' | 'mutes';

const EMPTY: Record<Mode, string> = {
  requests: 'No one is waiting for approval.',
  blocks: 'You haven’t blocked anyone.',
  mutes: 'You haven’t muted anyone.',
};

/** Follow requests (approve/decline), blocked and muted accounts (undo). */
export function PeopleManager({ mode, initial }: { mode: Mode; initial: UserSummary[] }) {
  const router = useRouter();
  const [users, setUsers] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(user: UserSummary, request: () => Promise<unknown>) {
    setBusy(user.id);
    setError(null);
    try {
      await request();
      setUsers((list) => list.filter((u) => u.id !== user.id));
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <UserList
        users={users}
        empty={EMPTY[mode]}
        action={(user) =>
          mode === 'requests' ? (
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  act(user, () => apiClient(`/me/follow-requests/${user.id}`, { method: 'POST' }))
                }
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onClick={() =>
                  act(user, () => apiClient(`/me/follow-requests/${user.id}`, { method: 'DELETE' }))
                }
              >
                Decline
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy !== null}
              onClick={() =>
                act(user, () =>
                  apiClient(`/users/${user.username}/${mode === 'blocks' ? 'block' : 'mute'}`, {
                    method: 'DELETE',
                  }),
                )
              }
            >
              {mode === 'blocks' ? 'Unblock' : 'Unmute'}
            </Button>
          )
        }
      />
    </div>
  );
}
