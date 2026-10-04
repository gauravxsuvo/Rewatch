'use client';

import type { WorkMoods } from '@rewatch/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { cannotVoteLine, moodColours, moodHref } from '@/lib/moods';

const CHIP =
  'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-opacity';

/**
 * How a work feels. Everyone sees the moods it has (each leads to its page); people who rated, liked
 * or finished it can tag it, up to a handful of moods, and take a tag back.
 */
export function WorkMoodsPanel({ mediaId, initial }: { mediaId: string; initial: WorkMoods }) {
  const [moods, setMoods] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A different answer from the server (after the person rated the work) replaces what is shown.
  const [source, setSource] = useState(initial);
  if (source !== initial) {
    setSource(initial);
    setMoods(initial);
  }

  async function toggle(slug: string, tagged: boolean) {
    setBusy(slug);
    setError(null);
    try {
      setMoods(
        await apiClient<WorkMoods>(`/media/${mediaId}/moods/${slug}`, {
          method: tagged ? 'DELETE' : 'PUT',
        }),
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  const votesOf = new Map(moods.items.map((item) => [item.slug, item]));
  const full = moods.mine >= moods.limit;
  const hint = cannotVoteLine(moods.reason);

  return (
    <div>
      {moods.canVote ? (
        <>
          <p className="mb-4 text-sm text-muted">
            Say how it feels. You can pick up to {moods.limit} ({moods.mine} chosen); others see how
            many people agree.
          </p>
          <ul aria-label="Moods you can give this work" className="flex flex-wrap gap-2">
            {moods.available.map((mood) => {
              const mine = votesOf.get(mood.slug)?.mine ?? false;
              const votes = votesOf.get(mood.slug)?.votes ?? 0;
              return (
                <li key={mood.slug}>
                  <button
                    type="button"
                    aria-pressed={mine}
                    disabled={busy !== null || (!mine && full)}
                    onClick={() => toggle(mood.slug, mine)}
                    style={moodColours(mood.slug)}
                    className={`${CHIP} ring-1 ring-inset disabled:opacity-40 ${
                      mine
                        ? 'bg-(--mood-edge) ring-(--mood-edge)'
                        : 'bg-(--mood-wash) ring-(--mood-edge) hover:opacity-80'
                    }`}
                  >
                    {mood.name}
                    {votes > 0 ? <span className="text-xs text-muted">{votes}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : moods.items.length > 0 ? (
        <ul aria-label="Moods" className="flex flex-wrap gap-2">
          {moods.items.map((item) => (
            <li key={item.slug}>
              <Link
                href={moodHref(item.slug)}
                style={moodColours(item.slug)}
                className={`${CHIP} bg-(--mood-wash) ring-1 ring-inset ring-(--mood-edge) hover:opacity-80`}
              >
                {item.name}
                {item.votes > 0 ? <span className="text-xs text-muted">{item.votes}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {hint ? <p className="mt-4 text-sm text-subtle">{hint}</p> : null}
      {error ? (
        <Notice tone="danger" className="mt-4">
          {error}
        </Notice>
      ) : null}
    </div>
  );
}
