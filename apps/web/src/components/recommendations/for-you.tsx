'use client';

import type { Recommendation, RecommendationFeedback, Recommendations } from '@rewatch/contracts';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { MediaCard } from '@/components/media/media-card';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { StarGlyph } from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { ratingLine } from '@/lib/discovery';
import { FEEDBACK_ACTIONS, describeReason, feedbackHint, isPersonal } from '@/lib/recommendations';

type Hidden = { item: Recommendation; index: number; feedback: RecommendationFeedback };

function Reasons({ item }: { item: Recommendation }) {
  return (
    <ul className="mt-2 space-y-1" aria-label={`Why ${item.media.title}`}>
      {item.reasons.map((reason, index) => {
        const { text, href } = describeReason(reason);
        return (
          <li key={`${reason.type}-${index}`} className="text-xs leading-snug text-muted">
            {href ? (
              <Link href={href} className="underline-offset-4 hover:text-fg hover:underline">
                {text}
              </Link>
            ) : (
              text
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Pick({
  item,
  onFeedback,
  busy,
}: {
  item: Recommendation;
  onFeedback: (feedback: RecommendationFeedback) => void;
  busy: boolean;
}) {
  const rating = ratingLine(item.ratingAverage, item.ratingCount);
  return (
    <li className="min-w-0">
      <MediaCard media={item.media} uniform />
      {rating ? (
        <p className="mt-1 inline-flex items-center gap-1 text-xs text-subtle">
          <StarGlyph className="size-3 text-star" />
          {rating}
        </p>
      ) : null}
      <Reasons item={item} />
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1">
        {FEEDBACK_ACTIONS.map((action) => (
          <button
            key={action.value}
            type="button"
            disabled={busy}
            onClick={() => onFeedback(action.value)}
            aria-label={`${action.label}: ${item.media.title}`}
            className="text-xs font-medium text-subtle underline-offset-4 transition-colors hover:text-fg hover:underline disabled:opacity-50"
          >
            {action.label}
          </button>
        ))}
      </div>
    </li>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mt-12 first:mt-8">
      <h2 className="font-display text-2xl sm:text-3xl">{title}</h2>
      {hint ? <p className="mt-1 text-sm text-muted">{hint}</p> : null}
      <ul className="mt-6 grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 lg:grid-cols-4">
        {children}
      </ul>
    </section>
  );
}

/**
 * The picks, each with its reasons and three ways to say "not this": a pick the person hides leaves
 * at once (the server never offers it again), with a way back for the last one.
 */
export function ForYou({ initial }: { initial: Recommendations }) {
  const [items, setItems] = useState(initial.items);
  const [last, setLast] = useState<Hidden | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function hide(item: Recommendation, feedback: RecommendationFeedback) {
    const index = items.findIndex((candidate) => candidate.media.id === item.media.id);
    setBusy(item.media.id);
    setError(null);
    try {
      await apiClient(`/me/recommendations/${item.media.id}/feedback`, {
        method: 'PUT',
        body: { feedback },
      });
      setItems((current) => current.filter((candidate) => candidate.media.id !== item.media.id));
      setLast({ item, index: Math.max(0, index), feedback });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function undo() {
    if (!last) return;
    setError(null);
    try {
      await apiClient(`/me/recommendations/${last.item.media.id}/feedback`, { method: 'DELETE' });
      setItems((current) => {
        const next = [...current];
        next.splice(Math.min(last.index, next.length), 0, last.item);
        return next;
      });
      setLast(null);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  const personal = items.filter(isPersonal);
  const filler = items.filter((item) => !isPersonal(item));

  return (
    <div>
      <div aria-live="polite" className="space-y-3">
        {last ? (
          <Notice className="flex flex-wrap items-center justify-between gap-3">
            <span>
              <span className="font-medium">{last.item.media.title}</span> hidden.{' '}
              {feedbackHint(last.feedback)}
            </span>
            <Button variant="ghost" size="sm" onClick={undo}>
              Undo
            </Button>
          </Notice>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>

      {personal.length > 0 ? (
        <Section title="Picked for you">
          {personal.map((item) => (
            <Pick
              key={item.media.id}
              item={item}
              busy={busy === item.media.id}
              onFeedback={(feedback) => hide(item, feedback)}
            />
          ))}
        </Section>
      ) : null}

      {filler.length > 0 ? (
        <Section
          title={
            personal.length > 0 ? 'Well rated, if you want something else' : 'Well rated right now'
          }
          hint={
            personal.length > 0
              ? 'Not picked for you: these are what people rate highest that you have not got yet.'
              : undefined
          }
        >
          {filler.map((item) => (
            <Pick
              key={item.media.id}
              item={item}
              busy={busy === item.media.id}
              onFeedback={(feedback) => hide(item, feedback)}
            />
          ))}
        </Section>
      ) : null}

      {items.length === 0 ? (
        <p className="mt-10 rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
          Nothing to pick from right now. Rate or log something, or browse the catalog.
        </p>
      ) : null}
    </div>
  );
}
