'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { ArrowUpIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { votesLabel } from '@/lib/discussions';
import { discussionsApi } from './api';

/**
 * A vote with its count. Signed-out visitors are sent to log in; the author sees the count but
 * cannot vote. The count is optimistic and settles on what the API says.
 */
export function VoteButton({
  discussionId,
  voted: initialVoted,
  count: initialCount,
  signedIn,
  own,
}: {
  discussionId: string;
  voted: boolean;
  count: number;
  signedIn: boolean;
  /** The viewer started it. */
  own: boolean;
}) {
  const pathname = usePathname();
  const [state, setState] = useState({ voted: initialVoted, count: initialCount });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const appearance = cn(
    'inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium tabular-nums ring-1 ring-inset transition-colors',
    state.voted ? 'bg-accent/10 text-accent ring-accent/40' : 'text-muted ring-line',
  );
  const content = (
    <>
      <ArrowUpIcon className="size-4" />
      {state.count}
    </>
  );
  if (own) {
    return (
      <span className={appearance} aria-label={votesLabel(state.count)}>
        {content}
      </span>
    );
  }
  if (!signedIn) {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        aria-label={`Log in to vote (${votesLabel(state.count)})`}
        className={cn(appearance, 'hover:text-fg hover:ring-line-strong')}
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
    setState({ voted: !before.voted, count: Math.max(before.count + (before.voted ? -1 : 1), 0) });
    try {
      const result = await (before.voted
        ? discussionsApi.unvote(discussionId)
        : discussionsApi.vote(discussionId));
      setState({ voted: result.voted, count: result.voteCount });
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
        aria-pressed={state.voted}
        aria-label={`${state.voted ? 'Take back your vote' : 'Vote for this discussion'} (${votesLabel(state.count)})`}
        onClick={() => void toggle()}
        disabled={pending}
        className={cn(appearance, 'hover:text-fg hover:ring-line-strong disabled:opacity-60')}
      >
        {content}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
