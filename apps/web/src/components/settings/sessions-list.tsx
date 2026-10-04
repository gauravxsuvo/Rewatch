'use client';

import type { Session } from '@rewatch/contracts';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { formatRelative } from '@/lib/format';
import { describeError } from '@/lib/forms';

export function SessionsList({ initial }: { initial: Session[] }) {
  const [sessions, setSessions] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  }

  const revoke = (id: string) =>
    run(id, async () => {
      await apiClient(`/auth/sessions/${id}`, { method: 'DELETE' });
      setSessions((list) => list.filter((s) => s.id !== id));
    });

  const revokeOthers = () =>
    run('others', async () => {
      await apiClient('/auth/sessions/revoke-all', { method: 'POST', body: {} });
      setSessions((list) => list.filter((s) => s.current));
    });

  const others = sessions.filter((s) => !s.current).length;

  return (
    <div className="flex flex-col gap-5">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
        {sessions.map((session) => (
          <li key={session.id} className="flex items-center justify-between gap-4 px-4 py-3.5">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className="truncate">{session.deviceLabel}</span>
                {session.current ? (
                  <span className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">
                    This device
                  </span>
                ) : null}
              </p>
              <p className="mt-0.5 text-sm text-subtle">
                {session.approximateIp ? `${session.approximateIp} · ` : ''}
                {/* Relative times drift between server and client render by design. */}
                <time dateTime={session.lastUsedAt} suppressHydrationWarning>
                  Active {formatRelative(session.lastUsedAt)}
                </time>
              </p>
            </div>
            {session.current ? null : (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => revoke(session.id)}
                disabled={busy !== null}
                aria-label={`Sign out ${session.deviceLabel}`}
              >
                {busy === session.id ? 'Signing out…' : 'Sign out'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others > 0 ? (
        <div>
          <Button variant="secondary" onClick={revokeOthers} disabled={busy !== null}>
            {busy === 'others'
              ? 'Signing out…'
              : `Sign out ${others} other ${others === 1 ? 'session' : 'sessions'}`}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-subtle">You&rsquo;re only signed in here.</p>
      )}
    </div>
  );
}
