'use client';

import type { ImportableKind, ProviderCandidate } from '@rewatch/contracts';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Artwork } from '@/components/media/artwork';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button, ButtonLink } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { mediaHref } from '@/lib/media';
import { PROVIDER_LABEL, requestMessage } from '@/lib/search';
import { searchApi } from './api';

const KINDS: Array<{ kind: ImportableKind; label: string }> = [
  { kind: 'film', label: 'Films' },
  { kind: 'series', label: 'Series & anime' },
  { kind: 'album', label: 'Albums' },
];

type Progress =
  | { state: 'asking' }
  | { state: 'waiting'; id: string }
  | { state: 'ready'; href: string }
  | { state: 'failed'; message: string };

const POLL_EVERY_MS = 1500;
const now = () => Date.now();
const GIVE_UP_AFTER_MS = 90_000;

const keyOf = (candidate: ProviderCandidate) =>
  `${candidate.provider}:${candidate.kind}:${candidate.externalId}`;

/**
 * "Not here? Look in the other sources." Searches TMDB, AniList and MusicBrainz on request
 * (never on its own: it spends their quota), shows what they have, and adds a pick to
 * Rewatch, waiting for the import to finish. Needs an account.
 */
export function OtherSources({
  q,
  signedIn,
  initialKind,
}: {
  q: string;
  signedIn: boolean;
  initialKind?: ImportableKind;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ImportableKind>(initialKind ?? 'film');
  // What the sources answered for a query and kind (or why they could not), kept with the
  // question, so a new question is "looking" until its answer arrives.
  const [outcome, setOutcome] = useState<
    | { q: string; kind: ImportableKind; items: ProviderCandidate[]; unavailable: string[] }
    | { q: string; kind: ImportableKind; error: string }
    | null
  >(null);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    searchApi
      .lookup(q, kind, controller.signal)
      .then((result) => setOutcome({ q, kind, ...result }))
      .catch((failure) => {
        if (!controller.signal.aborted) setOutcome({ q, kind, error: errorMessage(failure) });
      });
    return () => controller.abort();
  }, [open, q, kind]);

  function set(key: string, value: Progress) {
    setProgress((current) => ({ ...current, [key]: value }));
  }

  function poll(key: string, id: string, startedAt: number) {
    const timer = setTimeout(async () => {
      timers.current.delete(timer);
      try {
        const request = await searchApi.requestStatus(id);
        if (request.status === 'ready' && request.address) {
          set(key, { state: 'ready', href: mediaHref(request.address) });
        } else if (request.status === 'failed') {
          set(key, { state: 'failed', message: requestMessage(request) });
        } else if (now() - startedAt > GIVE_UP_AFTER_MS) {
          set(key, {
            state: 'failed',
            message: 'This is taking longer than usual. It will appear in search when it is done.',
          });
        } else {
          poll(key, id, startedAt);
        }
      } catch (failure) {
        set(key, { state: 'failed', message: errorMessage(failure) });
      }
    }, POLL_EVERY_MS);
    timers.current.add(timer);
  }

  async function add(candidate: ProviderCandidate) {
    const key = keyOf(candidate);
    set(key, { state: 'asking' });
    try {
      const request = await searchApi.request({
        provider: candidate.provider,
        kind: candidate.kind,
        externalId: candidate.externalId,
      });
      if (request.status === 'ready' && request.address) {
        set(key, { state: 'ready', href: mediaHref(request.address) });
      } else if (request.status === 'failed') {
        set(key, { state: 'failed', message: requestMessage(request) });
      } else {
        set(key, { state: 'waiting', id: request.id! });
        poll(key, request.id!, now());
      }
    } catch (failure) {
      set(key, { state: 'failed', message: errorMessage(failure) });
    }
  }

  const loginHref = `/login?next=${encodeURIComponent(`/search?q=${q}`)}`;

  if (!open) {
    return (
      <div className="mt-10 rounded-2xl p-5 ring-1 ring-inset ring-line">
        <p className="font-medium">Not finding it?</p>
        <p className="mt-1 text-sm text-muted">
          Rewatch only holds what people have asked for so far. You can look for the title at TMDB,
          AniList and MusicBrainz and add it.
        </p>
        <div className="mt-4">
          {signedIn ? (
            <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
              Search other sources
            </Button>
          ) : (
            <ButtonLink href={loginHref} variant="secondary" size="sm">
              Log in to search other sources
            </ButtonLink>
          )}
        </div>
      </div>
    );
  }

  const answered = outcome?.q === q && outcome.kind === kind ? outcome : null;
  const items = answered && 'items' in answered ? answered.items : null;
  const unavailable = answered && 'items' in answered ? answered.unavailable : [];
  const error = answered && 'error' in answered ? answered.error : null;
  const searching = answered === null;
  return (
    <section
      aria-label="Other sources"
      className="mt-10 rounded-2xl p-5 ring-1 ring-inset ring-line"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl">In other sources</h2>
        <div role="group" aria-label="Kind" className="flex gap-2">
          {KINDS.map((option) => (
            <button
              key={option.kind}
              type="button"
              aria-pressed={kind === option.kind}
              onClick={() => setKind(option.kind)}
              className={cn(
                'h-8 rounded-full px-3.5 text-sm font-medium transition-colors',
                kind === option.kind
                  ? 'bg-fg text-bg'
                  : 'text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {searching ? <p className="mt-4 text-sm text-muted">Looking…</p> : null}
      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {unavailable.length > 0 ? (
        <p className="mt-4 text-sm text-muted">
          {unavailable
            .map((id) => PROVIDER_LABEL[id as keyof typeof PROVIDER_LABEL] ?? id)
            .join(', ')}{' '}
          did not answer; what follows comes from the others.
        </p>
      ) : null}
      {items && items.length === 0 ? (
        <p className="mt-4 text-sm text-muted">Nothing under “{q}” in these sources either.</p>
      ) : null}

      {items && items.length > 0 ? (
        <ul className="mt-4 divide-y divide-line">
          {items.map((candidate) => {
            const key = keyOf(candidate);
            const state = progress[key];
            return (
              <li key={key} className="flex items-center gap-4 py-3">
                <div className="w-12 shrink-0">
                  <Artwork
                    seed={key}
                    kind={candidate.kind === 'album' ? 'album' : candidate.kind}
                    title={candidate.title}
                    src={candidate.posterUrl}
                    byline={candidate.byline}
                    sizes="64px"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {candidate.title}
                    {candidate.year ? (
                      <span className="font-normal text-subtle"> ({candidate.year})</span>
                    ) : null}
                  </p>
                  <p className="truncate text-sm text-subtle">
                    {[candidate.byline, PROVIDER_LABEL[candidate.provider]]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {candidate.overview ? (
                    <p className="mt-1 line-clamp-2 text-sm text-muted">{candidate.overview}</p>
                  ) : null}
                  {state?.state === 'failed' ? (
                    <p role="alert" className="mt-1 text-sm text-danger">
                      {state.message}
                    </p>
                  ) : null}
                </div>
                <div className="shrink-0 text-right">
                  {candidate.inCatalog ? (
                    <ButtonLink href={mediaHref(candidate.inCatalog)} variant="ghost" size="sm">
                      Open
                    </ButtonLink>
                  ) : state?.state === 'ready' ? (
                    <Link
                      href={state.href}
                      className="text-sm font-medium text-accent underline underline-offset-4"
                    >
                      Added — open it
                    </Link>
                  ) : state?.state === 'asking' || state?.state === 'waiting' ? (
                    <span role="status" className="text-sm text-muted">
                      Adding…
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void add(candidate)}
                      aria-label={`Add ${candidate.title} to Rewatch`}
                    >
                      Add to Rewatch
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="mt-4 text-xs text-subtle">
        Film and series data comes from TMDB, anime from AniList and music from MusicBrainz.
      </p>
    </section>
  );
}
