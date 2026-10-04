'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ButtonLink } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { describeError } from '@/lib/forms';

type State = { status: 'pending' } | { status: 'done' } | { status: 'failed'; message: string };

/**
 * Redeems an emailed link token once on mount (POST, so link scanners that only
 * fetch the page cannot consume it) and reports the outcome.
 */
export function TokenAction({
  endpoint,
  token,
  successMessage,
  failureHint,
}: {
  endpoint: '/auth/verify-email' | '/auth/email/confirm';
  token: string;
  successMessage: string;
  failureHint: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: 'pending' });
  const started = useRef(false);

  useEffect(() => {
    // Strict Mode mounts effects twice in development; a token can only be used once.
    if (started.current) return;
    started.current = true;
    apiClient(endpoint, { method: 'POST', body: { token } })
      .then(() => {
        setState({ status: 'done' });
        router.refresh();
      })
      .catch((error: unknown) => {
        const message =
          error instanceof ApiError ? describeError(error) : 'Something went wrong. Try again.';
        setState({ status: 'failed', message });
      });
  }, [endpoint, token, router]);

  if (state.status === 'pending') {
    return <Notice>Checking your link…</Notice>;
  }
  if (state.status === 'done') {
    return (
      <div className="flex flex-col items-start gap-6">
        <Notice tone="success">{successMessage}</Notice>
        <ButtonLink href="/" size="lg">
          Continue to Rewatch
        </ButtonLink>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-6">
      <Notice tone="danger">{state.message}</Notice>
      <p className="text-sm text-muted">{failureHint}</p>
      <ButtonLink href="/settings/account" variant="secondary">
        Go to account settings
      </ButtonLink>
    </div>
  );
}
