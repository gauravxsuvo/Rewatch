'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

/**
 * What a page shows when it fails to render (typically the API is restarting for a few
 * seconds during an update). The shell around it keeps working.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <section className="mx-auto w-full max-w-xl px-5 pb-24 pt-24 text-center">
      <p className="text-sm font-medium tracking-wide text-muted">Something went wrong</p>
      <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">
        That didn&apos;t <em className="text-accent">load.</em>
      </h1>
      <p className="mt-4 leading-relaxed text-muted">
        It is probably only a hiccup on our side, and we may be in the middle of an update. Try
        again in a moment.
      </p>
      {error.digest ? <p className="mt-3 text-xs text-subtle">Reference: {error.digest}</p> : null}
      <div className="mt-8 flex justify-center gap-3">
        <Button onClick={reset}>Try again</Button>
        <Link
          href="/"
          className="inline-flex h-11 items-center rounded-full px-5 text-sm font-medium text-muted hover:text-fg"
        >
          Go home
        </Link>
      </div>
    </section>
  );
}
