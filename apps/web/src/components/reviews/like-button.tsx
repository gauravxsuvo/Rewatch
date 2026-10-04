'use client';

import type { LikeResult } from '@rewatch/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { HeartIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/components/tracking/use-tracking';

/**
 * A like with its count. Signed-out visitors are sent to log in; the author of
 * the thing sees the count but cannot like it. The count is optimistic and
 * settles on what the API says.
 */
export function LikeButton({
  liked: initialLiked,
  count: initialCount,
  signedIn,
  own,
  noun,
  like,
  unlike,
}: {
  liked: boolean;
  count: number;
  signedIn: boolean;
  /** The viewer wrote it. */
  own: boolean;
  /** "review" or "comment", for the accessible label. */
  noun: string;
  like: () => Promise<LikeResult>;
  unlike: () => Promise<LikeResult>;
}) {
  const pathname = usePathname();
  const [state, setState] = useState({ liked: initialLiked, count: initialCount });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const label = `${state.count} ${state.count === 1 ? 'like' : 'likes'}`;
  const appearance = cn(
    'inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm tabular-nums transition-colors',
    state.liked ? 'text-accent' : 'text-muted',
  );

  if (own || !signedIn) {
    const content = (
      <>
        <HeartIcon filled={state.liked} className="size-4" />
        {state.count}
      </>
    );
    return own ? (
      <span className={appearance} aria-label={label}>
        {content}
      </span>
    ) : (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        aria-label={`Log in to like this ${noun} (${label})`}
        className={cn(appearance, 'hover:text-fg')}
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
    setState({ liked: !before.liked, count: Math.max(before.count + (before.liked ? -1 : 1), 0) });
    try {
      const result = await (before.liked ? unlike() : like());
      setState({ liked: result.liked, count: result.likeCount });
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
        aria-pressed={state.liked}
        aria-label={`Like this ${noun} (${label})`}
        onClick={() => void toggle()}
        className={cn(appearance, 'hover:bg-surface-2 hover:text-fg disabled:opacity-60')}
      >
        <HeartIcon filled={state.liked} className="size-4" />
        {state.count}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
