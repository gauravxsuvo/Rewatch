'use client';

import type { LookupScope, ProviderCandidate } from '@rewatch/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Artwork } from '@/components/media/artwork';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button, ButtonLink } from '@/components/ui/button';
import { NextArrow } from '@/components/ui/icons';
import { RowsSkeleton } from '@/components/ui/page-skeletons';
import { cn } from '@/lib/cn';
import { mediaHref } from '@/lib/media';
import {
  CANDIDATE_GROUP_LABEL,
  CANDIDATE_GROUPS,
  candidateGroup,
  LOOKUP_CHIPS,
  lookupHint,
  requestMessage,
  type LookupChoice,
} from '@/lib/search';
import { searchApi } from './api';

/** With everything at once, each group gets this many rows (pick one to see them all). */
const PER_GROUP_WHEN_ALL = 5;

type Progress =
  | { state: 'asking' }
  | { state: 'waiting'; id: string }
  | { state: 'ready'; href: string }
  | { state: 'failed'; message: string };

const POLL_EVERY_MS = 1500;
const now = () => Date.now();
const GIVE_UP_AFTER_MS = 90_000;

// A song is added with its album or single, so several songs can share one id: the title tells them apart.
const keyOf = (candidate: ProviderCandidate) =>
  `${candidate.provider}:${candidate.kind}:${candidate.externalId}:${candidate.match}:${candidate.match === 'song' ? candidate.title : ''}`;

type Outcome =
  | { q: string; scope: LookupChoice; items: ProviderCandidate[]; unavailable: string[] }
  | { q: string; scope: LookupChoice; error: string };

/**
 * "Not here? Look in the wider catalog." Searches the outside film, series and music
 * databases (works, songs, artists), shows what they have, and adds a pick to Rewatch, opening
 * it as soon as the import is done. It starts by itself when the catalog had little to show for
 * the search (`auto`) and otherwise waits to be asked, because every search spends their quota.
 * Needs an account.
 */
export function OtherSources({
  q,
  signedIn,
  initialScope,
  auto,
}: {
  q: string;
  signedIn: boolean;
  initialScope?: LookupScope;
  auto: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(auto && signedIn);
  const [scope, setScope] = useState<LookupChoice>(initialScope ?? 'all');
  // What the sources answered for a query and scope (or why they could not), kept with the
  // question, so a new question is "looking" until its answer arrives.
  const [outcome, setOutcome] = useState<Outcome | null>(null);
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
      .lookup(q, scope, controller.signal)
      .then((result) => setOutcome({ q, scope, ...result }))
      .catch((failure) => {
        if (!controller.signal.aborted) setOutcome({ q, scope, error: errorMessage(failure) });
      });
    return () => controller.abort();
  }, [open, q, scope]);

  function set(key: string, value: Progress) {
    setProgress((current) => ({ ...current, [key]: value }));
  }

  /** The work is in the catalog: take the person to it. */
  function arrived(key: string, href: string) {
    set(key, { state: 'ready', href });
    router.push(href);
  }

  function poll(key: string, id: string, startedAt: number) {
    const timer = setTimeout(async () => {
      timers.current.delete(timer);
      try {
        const request = await searchApi.requestStatus(id);
        if (request.status === 'ready' && request.address) {
          arrived(key, mediaHref(request.address));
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
        arrived(key, mediaHref(request.address));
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
        <p className="font-medium">Can&rsquo;t find it?</p>
        <p className="mt-1 text-sm text-muted">
          Rewatch only holds the titles people have added so far. You can look for yours in the
          wider catalog and add it with one click.
        </p>
        <div className="mt-4">
          {signedIn ? (
            <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
              Search the wider catalog
            </Button>
          ) : (
            <ButtonLink href={loginHref} variant="secondary" size="sm">
              Log in to search the wider catalog
            </ButtonLink>
          )}
        </div>
      </div>
    );
  }

  const answered = outcome?.q === q && outcome.scope === scope ? outcome : null;
  const found = answered && 'items' in answered ? answered : null;
  // With everything at once, what the catalog already holds is on the page above.
  const items = found
    ? found.items.filter((candidate) => scope !== 'all' || !candidate.inCatalog)
    : null;
  const unavailable = found ? found.unavailable : [];
  const error = answered && 'error' in answered ? answered.error : null;
  const searching = answered === null;

  const groups = CANDIDATE_GROUPS.map((group) => {
    const inGroup = (items ?? []).filter((candidate) => candidateGroup(candidate) === group);
    return { group, items: scope === 'all' ? inGroup.slice(0, PER_GROUP_WHEN_ALL) : inGroup };
  }).filter((entry) => entry.items.length > 0);

  function row(candidate: ProviderCandidate) {
    const key = keyOf(candidate);
    const state = progress[key];
    const isSong = candidate.match === 'song';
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
          <p className="truncate text-sm text-subtle">{candidate.byline ?? ''}</p>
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
              {isSong ? 'Open album' : 'Open'}
            </ButtonLink>
          ) : state?.state === 'ready' ? (
            <Link
              href={state.href}
              className="text-sm font-medium text-accent underline underline-offset-4"
            >
              Added. Open it <NextArrow />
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
              aria-label={
                isSong
                  ? `Add ${candidate.title} to Rewatch with its album or single and open it`
                  : `Add ${candidate.title} to Rewatch and open it`
              }
            >
              Add and open
            </Button>
          )}
        </div>
      </li>
    );
  }

  return (
    <section
      aria-label="Wider catalog"
      className="mt-10 rounded-2xl p-5 ring-1 ring-inset ring-line"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl">
            {auto ? 'More from the wider catalog' : 'In the wider catalog'}
          </h2>
          <p className="mt-1 text-sm text-muted">{lookupHint(scope)}</p>
        </div>
        <div role="group" aria-label="Kind" className="flex flex-wrap gap-2">
          {LOOKUP_CHIPS.map((option) => (
            <button
              key={option.scope}
              type="button"
              aria-pressed={scope === option.scope}
              onClick={() => setScope(option.scope)}
              className={cn(
                'h-8 rounded-full px-3.5 text-sm font-medium transition-colors',
                scope === option.scope
                  ? 'bg-fg text-bg'
                  : 'text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {searching ? (
        <div aria-busy="true">
          <p role="status" className="mt-4 text-sm text-muted">
            Looking for &ldquo;{q}&rdquo; in the wider catalog…
          </p>
          <RowsSkeleton lead="poster" rows={3} />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {unavailable.length > 0 ? (
        <p className="mt-4 text-sm text-muted">
          Part of the wider catalog did not answer, so this list may be shorter than usual.
        </p>
      ) : null}
      {items && items.length === 0 ? (
        <p className="mt-4 text-sm text-muted">
          {scope === 'all' && found && found.items.length > 0
            ? 'Everything the wider catalog has under this name is already on Rewatch.'
            : `Nothing under “${q}” in the wider catalog either.`}
        </p>
      ) : null}

      {groups.map((entry) => (
        <div key={entry.group} className="mt-4">
          {scope === 'all' ? (
            <h3 className="text-xs font-medium uppercase tracking-wide text-subtle">
              {CANDIDATE_GROUP_LABEL[entry.group]}
            </h3>
          ) : null}
          <ul className="divide-y divide-line">{entry.items.map(row)}</ul>
        </div>
      ))}
    </section>
  );
}
