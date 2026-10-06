'use client';

import type {
  MediaSummary,
  MergeCandidate,
  MergeEntity,
  MergePreview,
  MergeResult,
  Page,
  PersonSummary,
} from '@rewatch/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { candidateLine, collisionNotes, ENTITY_LABEL, movedRows } from '@/lib/catalog-admin';
import { cleanQuery, isSearchable } from '@/lib/search';
import { cn } from '@/lib/cn';

const api = {
  find: async (entity: MergeEntity, q: string, signal: AbortSignal): Promise<MergeCandidate[]> => {
    if (entity === 'media') {
      const page = await apiClient<Page<MediaSummary>>(
        `/search/works?${new URLSearchParams({ q, limit: '8' })}`,
        { signal },
      );
      return page.items
        .filter((work) => ['film', 'series', 'album'].includes(work.kind))
        .map((media) => ({ entity: 'media' as const, media }));
    }
    // Cast and crew and artists are searched apart; a person to merge may be either.
    const params = new URLSearchParams({ q, limit: '8' });
    const [crew, artists] = await Promise.all(
      (['people', 'artists'] as const).map((type) =>
        apiClient<Page<PersonSummary>>(`/search/${type}?${params}`, { signal }),
      ),
    );
    const seen = new Set<string>();
    return [...crew!.items, ...artists!.items]
      .filter((person) => !seen.has(person.id) && seen.add(person.id))
      .map((person) => ({ entity: 'person' as const, person }));
  },
  similar: (entity: MergeEntity, id: string) =>
    apiClient<{ items: MergeCandidate[] }>(`/admin/catalog/${entity}/similar?id=${id}`),
  preview: (entity: MergeEntity, fromId: string, intoId: string) =>
    apiClient<MergePreview>(
      `/admin/catalog/${entity}/preview?${new URLSearchParams({ fromId, intoId })}`,
    ),
  merge: (entity: MergeEntity, body: { fromId: string; intoId: string; note?: string }) =>
    apiClient<MergeResult>(`/admin/catalog/${entity}/merge`, { method: 'POST', body }),
};

/** Pick one work or person by searching for it (or from the suggestions). */
function Picker({
  entity,
  label,
  chosen,
  onChoose,
  suggestions,
  hide,
}: {
  entity: MergeEntity;
  label: string;
  chosen: MergeCandidate | null;
  onChoose: (candidate: MergeCandidate | null) => void;
  suggestions?: MergeCandidate[];
  hide?: string;
}) {
  const inputId = useId();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<{ q: string; items: MergeCandidate[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = cleanQuery(text);

  useEffect(() => {
    if (!isSearchable(q)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .find(entity, q, controller.signal)
        .then((items) => {
          setAnswer({ q, items });
          setError(null);
        })
        .catch((failure) => {
          if (!controller.signal.aborted) setError(errorMessage(failure));
        });
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, q]);

  if (chosen) {
    const line = candidateLine(chosen);
    return (
      <div className="rounded-xl p-4 ring-1 ring-inset ring-line-strong">
        <p className="text-sm font-medium text-muted">{label}</p>
        <p className="mt-2 truncate font-display text-xl">
          <Link href={line.href} className="hover:text-accent" target="_blank">
            {line.title}
          </Link>
        </p>
        <p className="truncate text-sm text-subtle">{line.detail}</p>
        <button
          type="button"
          onClick={() => onChoose(null)}
          className="mt-3 text-sm font-medium text-accent underline underline-offset-4 hover:opacity-80"
        >
          Choose another
        </button>
      </div>
    );
  }

  const shown = (isSearchable(q) && answer?.q === q ? answer.items : (suggestions ?? [])).filter(
    (candidate) => candidateLine(candidate).id !== hide,
  );
  return (
    <div className="rounded-xl p-4 ring-1 ring-inset ring-line">
      <label htmlFor={inputId} className="text-sm font-medium text-muted">
        {label}
      </label>
      <input
        id={inputId}
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={100}
        autoComplete="off"
        placeholder={`Search for the ${ENTITY_LABEL[entity].one}…`}
        className="mt-2 h-10 w-full rounded-lg bg-surface px-3 text-sm ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {!isSearchable(q) && suggestions && suggestions.length > 0 ? (
        <p className="mt-3 text-xs font-medium uppercase tracking-wide text-subtle">
          Looks like it
        </p>
      ) : null}
      <ul className="mt-2 divide-y divide-line">
        {shown.map((candidate) => {
          const line = candidateLine(candidate);
          return (
            <li key={line.id}>
              <button
                type="button"
                onClick={() => onChoose(candidate)}
                className="flex w-full flex-col items-start py-2.5 text-left hover:text-accent"
              >
                <span className="max-w-full truncate text-sm font-medium">{line.title}</span>
                <span className="max-w-full truncate text-xs text-subtle">{line.detail}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {isSearchable(q) && answer?.q === q && shown.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Nothing found.</p>
      ) : null}
    </div>
  );
}

/**
 * Merge a duplicate into the work or person that survives (ADR-048): choose both, read what
 * would move and where the two collide, write down why, confirm. There is no undo.
 */
export function MergeTool() {
  const router = useRouter();
  const [entity, setEntity] = useState<MergeEntity>('media');
  const [from, setFrom] = useState<MergeCandidate | null>(null);
  const [into, setInto] = useState<MergeCandidate | null>(null);
  const [similar, setSimilar] = useState<{ id: string; items: MergeCandidate[] } | null>(null);
  const [shown, setShown] = useState<
    { key: string; preview: MergePreview } | { key: string; error: string } | null
  >(null);
  const [note, setNote] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [merging, setMerging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<{
    result: MergeResult;
    title: string;
    intoTitle: string;
  } | null>(null);

  const fromId = from ? candidateLine(from).id : null;
  const intoId = into ? candidateLine(into).id : null;
  const pairKey = fromId && intoId ? `${entity}:${fromId}:${intoId}` : null;

  useEffect(() => {
    if (!fromId) return;
    let live = true;
    api
      .similar(entity, fromId)
      .then((result) => live && setSimilar({ id: fromId, items: result.items }))
      .catch(() => live && setSimilar({ id: fromId, items: [] }));
    return () => {
      live = false;
    };
  }, [entity, fromId]);

  useEffect(() => {
    if (!pairKey || !fromId || !intoId) return;
    let live = true;
    api
      .preview(entity, fromId, intoId)
      .then((preview) => live && setShown({ key: pairKey, preview }))
      .catch((failure) => live && setShown({ key: pairKey, error: errorMessage(failure) }));
    return () => {
      live = false;
    };
  }, [entity, fromId, intoId, pairKey]);

  function reset(next: MergeEntity = entity) {
    setEntity(next);
    setFrom(null);
    setInto(null);
    setSimilar(null);
    setShown(null);
    setNote('');
    setUnderstood(false);
    setProblem(null);
  }

  async function merge() {
    if (!fromId || !intoId || !from || !into) return;
    setMerging(true);
    setProblem(null);
    try {
      const result = await api.merge(entity, {
        fromId,
        intoId,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setDone({
        result,
        title: candidateLine(from).title,
        intoTitle: candidateLine(into).title,
      });
      reset();
      // The log below the tool is rendered on the server: read it again.
      router.refresh();
    } catch (failure) {
      setProblem(errorMessage(failure));
    } finally {
      setMerging(false);
    }
  }

  const answered = shown && pairKey && shown.key === pairKey ? shown : null;
  const preview = answered && 'preview' in answered ? answered.preview : null;
  const previewError = answered && 'error' in answered ? answered.error : null;
  const suggestions = similar && similar.id === fromId ? similar.items : undefined;

  return (
    <div className="flex flex-col gap-6">
      <div role="group" aria-label="What to merge" className="flex gap-2">
        {(Object.keys(ENTITY_LABEL) as MergeEntity[]).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={entity === value}
            onClick={() => reset(value)}
            className={cn(
              'h-8 rounded-full px-3.5 text-sm font-medium transition-colors',
              entity === value
                ? 'bg-fg text-bg'
                : 'text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong',
            )}
          >
            {ENTITY_LABEL[value].many}
          </button>
        ))}
      </div>

      {done ? (
        <Notice tone="success">
          <strong className="font-medium">Merged.</strong> “{done.title}” now redirects to “
          {done.intoTitle}”. {movedSentence(done.result)} It is in the log below.
        </Notice>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Picker
          entity={entity}
          label="The duplicate (it will become a redirect)"
          chosen={from}
          onChoose={(candidate) => {
            setFrom(candidate);
            setInto(null);
            setDone(null);
          }}
          hide={intoId ?? undefined}
        />
        <Picker
          entity={entity}
          label="The one to keep"
          chosen={into}
          onChoose={(candidate) => {
            setInto(candidate);
            setDone(null);
          }}
          suggestions={suggestions}
          hide={fromId ?? undefined}
        />
      </div>

      {previewError ? <Notice tone="danger">{previewError}</Notice> : null}
      {pairKey && !answered ? (
        <p className="text-sm text-muted">Counting what would move…</p>
      ) : null}

      {preview ? (
        <section
          aria-label="What would move"
          className="rounded-2xl p-5 ring-1 ring-inset ring-line"
        >
          <h2 className="font-display text-xl">What would move</h2>
          {movedRows(preview.counts).length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              Nothing points at the duplicate except its own record: it only becomes a redirect.
            </p>
          ) : (
            <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
              {movedRows(preview.counts).map((row) => (
                <div key={row.label} className="flex justify-between gap-4">
                  <dt className="text-muted">{row.label}</dt>
                  <dd className="font-medium tabular-nums">{row.value.toLocaleString('en')}</dd>
                </div>
              ))}
            </dl>
          )}
          {collisionNotes(preview.counts).length > 0 ? (
            <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">
              {collisionNotes(preview.counts).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}

          <div className="mt-6 flex flex-col gap-4">
            <div>
              <label htmlFor="merge-note" className="text-sm font-medium">
                Why (kept in the log)
              </label>
              <textarea
                id="merge-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={500}
                rows={2}
                className="mt-1.5 w-full rounded-lg bg-surface px-3 py-2 text-sm ring-1 ring-inset ring-line hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
            </div>
            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={understood}
                onChange={(event) => setUnderstood(event.target.checked)}
                className="mt-0.5 size-4 accent-[var(--color-accent)]"
              />
              <span>I understand this cannot be undone.</span>
            </label>
            {problem ? (
              <p role="alert" className="text-sm text-danger">
                {problem}
              </p>
            ) : null}
            <div>
              <Button
                variant="danger"
                disabled={!understood || merging}
                onClick={() => void merge()}
              >
                {merging ? 'Merging…' : 'Merge'}
              </Button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function movedSentence(result: MergeResult): string {
  const counts = result.counts;
  const parts = [
    counts.trackers
      ? `${counts.trackers.toLocaleString('en')} people’s ratings and statuses`
      : null,
    counts.reviews ? `${counts.reviews.toLocaleString('en')} reviews` : null,
    counts.discussions ? `${counts.discussions.toLocaleString('en')} discussions` : null,
    counts.listItems ? `${counts.listItems.toLocaleString('en')} list entries` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(', ')} moved with it.` : 'Nothing else needed to move.';
}
