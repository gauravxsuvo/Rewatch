'use client';

import type { HiddenPick, HiddenPicks } from '@rewatch/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { mediaHref } from '@/lib/media';
import { feedbackLabel } from '@/lib/recommendations';
import { ChevronDownIcon, ChevronUpIcon } from '@/components/ui/icons';

/** What the person hid from their picks, with a way to bring each back. Loaded when opened. */
export function HiddenPicksPanel({ total }: { total: number }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<HiddenPick[] | null>(null);
  const [count, setCount] = useState(total);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (count === 0 && !open) return null;

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && items === null) {
      setLoading(true);
      setError(null);
      try {
        const result = await apiClient<HiddenPicks>('/me/recommendations/hidden?limit=100');
        setItems(result.items);
        setCount(result.total);
      } catch (failure) {
        setError(errorMessage(failure));
      } finally {
        setLoading(false);
      }
    }
  }

  async function bringBack(pick: HiddenPick) {
    setError(null);
    try {
      await apiClient(`/me/recommendations/${pick.media.id}/feedback`, { method: 'DELETE' });
      setItems((current) => (current ?? []).filter((item) => item.media.id !== pick.media.id));
      setCount((current) => Math.max(0, current - 1));
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <section className="mt-16 border-t border-line pt-8" aria-labelledby="hidden-picks">
      <h2 id="hidden-picks" className="text-sm font-medium">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="text-muted underline-offset-4 hover:text-fg hover:underline"
        >
          Hidden picks ({count}){' '}
          {open ? (
            <ChevronUpIcon className="inline-block size-[1.1em] align-[-0.2em]" />
          ) : (
            <ChevronDownIcon className="inline-block size-[1.1em] align-[-0.2em]" />
          )}
        </button>
      </h2>
      {open ? (
        <div className="mt-4">
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {loading ? <p className="text-sm text-muted">Loading…</p> : null}
          {items && items.length === 0 ? (
            <p className="text-sm text-muted">Nothing hidden.</p>
          ) : null}
          <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
            {(items ?? []).map((pick) => (
              <li key={pick.media.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <Link
                    href={mediaHref(pick.media.address)}
                    className="block truncate text-sm font-medium hover:text-accent"
                  >
                    {pick.media.title}
                  </Link>
                  <p className="text-xs text-subtle">
                    {[pick.media.releaseYear, feedbackLabel(pick.feedback)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => bringBack(pick)}>
                  Bring back
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
