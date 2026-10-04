'use client';

import type { SaveResult } from '@rewatch/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { BookmarkIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';

const pill =
  'inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-sm font-medium ring-1 ring-inset transition-colors disabled:opacity-60';

/**
 * Save a list to find it again (your saved lists are private to you). Signed-out
 * visitors are sent to log in; the owner just sees how many people saved it.
 */
export function SaveButton({
  saved: initialSaved,
  count: initialCount,
  signedIn,
  own,
  save,
  unsave,
}: {
  saved: boolean;
  count: number;
  signedIn: boolean;
  own: boolean;
  save: () => Promise<SaveResult>;
  unsave: () => Promise<SaveResult>;
}) {
  const pathname = usePathname();
  const [state, setState] = useState({ saved: initialSaved, count: initialCount });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = `${state.count} ${state.count === 1 ? 'save' : 'saves'}`;

  if (own || !signedIn) {
    const content = (
      <>
        <BookmarkIcon filled={state.saved} className="size-4" />
        {state.count}
      </>
    );
    const idle = cn(pill, 'bg-surface-2 text-muted ring-line');
    return own ? (
      <span className={idle} aria-label={label}>
        {content}
      </span>
    ) : (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        aria-label={`Log in to save this list (${label})`}
        className={cn(idle, 'hover:text-fg hover:ring-line-strong')}
      >
        {content}
      </Link>
    );
  }

  async function toggle() {
    if (pending) return;
    const before = state;
    setPending(true);
    setError(null);
    setState({ saved: !before.saved, count: Math.max(before.count + (before.saved ? -1 : 1), 0) });
    try {
      const result = await (before.saved ? unsave() : save());
      setState({ saved: result.saved, count: result.saveCount });
    } catch (failure) {
      setState(before);
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        aria-pressed={state.saved}
        aria-label={`${state.saved ? 'Saved' : 'Save this list'} (${label})`}
        disabled={pending}
        onClick={() => void toggle()}
        className={cn(
          pill,
          state.saved
            ? 'bg-accent/10 text-accent ring-accent/40'
            : 'bg-surface-2 text-muted ring-line hover:text-fg hover:ring-line-strong',
        )}
      >
        <BookmarkIcon filled={state.saved} className="size-4" />
        {state.saved ? 'Saved' : 'Save'}
        <span className="tabular-nums text-subtle">{state.count}</span>
      </button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/** Copies the list's address (or opens the system share sheet where there is one). */
export function ShareButton({ title }: { title: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function share() {
    const url = window.location.href;
    try {
      if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch (failure) {
      if (failure instanceof DOMException && failure.name === 'AbortError') return; // closed the sheet
      setStatus('failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus('idle'), 2500);
  }

  return (
    <button
      type="button"
      onClick={() => void share()}
      className={cn(pill, 'bg-surface-2 text-muted ring-line hover:text-fg hover:ring-line-strong')}
    >
      {status === 'copied' ? 'Link copied' : status === 'failed' ? 'Copy the address bar' : 'Share'}
    </button>
  );
}
