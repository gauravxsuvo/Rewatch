'use client';

import { useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { describeError } from '@/lib/forms';
import { cn } from '@/lib/cn';

/** "Resend link" action for unverified email addresses. */
export function ResendVerification({ className }: { className?: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function resend() {
    setState('sending');
    setError(null);
    try {
      await apiClient('/auth/verify-email/resend', { method: 'POST' });
      setState('sent');
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : 'Could not send. Try again.');
      setState('idle');
    }
  }

  if (state === 'sent') {
    return (
      <span role="status" className={cn('text-sm text-success', className)}>
        Sent — check your inbox.
      </span>
    );
  }
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-3', className)}>
      <button
        type="button"
        onClick={resend}
        disabled={state === 'sending'}
        className="text-sm font-medium text-fg underline underline-offset-4 hover:text-accent disabled:opacity-60"
      >
        {state === 'sending' ? 'Sending…' : 'Resend link'}
      </button>
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
