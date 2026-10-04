'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ReportButton } from '@/components/moderation/report-dialog';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { describeError } from '@/lib/forms';

/** Overflow menu on someone else's profile: mute and block. */
export function ProfileMenu({
  userId,
  username,
  muting,
  blocking,
}: {
  userId: string;
  username: string;
  muting: boolean;
  blocking: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !root.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  async function run(path: 'mute' | 'block', active: boolean) {
    if (path === 'block' && !active) {
      const ok = window.confirm(
        `Block @${username}? You will stop following each other, and they won't be able to see your profile or follow you.`,
      );
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiClient(`/users/${username}/${path}`, { method: active ? 'DELETE' : 'POST' });
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const item =
    'block w-full rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-surface-2 disabled:opacity-50';
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
        onClick={() => setOpen((value) => !value)}
        className="grid size-10 place-items-center rounded-full text-muted ring-1 ring-inset ring-line transition-colors hover:text-fg hover:ring-line-strong"
      >
        <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden>
          <circle cx="4" cy="10" r="1.6" />
          <circle cx="10" cy="10" r="1.6" />
          <circle cx="16" cy="10" r="1.6" />
        </svg>
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-2 w-48 rounded-xl bg-surface p-1.5 shadow-lg ring-1 ring-line"
        >
          <button
            role="menuitem"
            type="button"
            className={item}
            disabled={busy}
            onClick={() => run('mute', muting)}
          >
            {muting ? 'Unmute' : 'Mute'} @{username}
          </button>
          <button
            role="menuitem"
            type="button"
            className={`${item} text-danger`}
            disabled={busy}
            onClick={() => run('block', blocking)}
          >
            {blocking ? 'Unblock' : 'Block'} @{username}
          </button>
          <ReportButton
            entityType="user"
            entityId={userId}
            signedIn
            label={`Report @${username}`}
            className="h-auto w-full justify-start rounded-md px-3 py-2 text-left"
          />
          {error ? <p className="px-3 py-2 text-sm text-danger">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
