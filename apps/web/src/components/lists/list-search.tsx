'use client';

import { ListErrorCode, type MediaSummary, type PersonSummary } from '@rewatch/contracts';
import { useEffect, useId, useState } from 'react';
import { Artwork, Portrait } from '@/components/media/artwork';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { CheckIcon, PlusIcon } from '@/components/ui/icons';
import { ApiError } from '@/lib/api/errors';
import { KIND_LABEL } from '@/lib/media';
import { cleanQuery, isSearchable } from '@/lib/search';
import { listsApi } from './api';

type Subject = { mediaId: string } | { personId: string };

interface Found {
  term: string;
  works: MediaSummary[];
  people: PersonSummary[];
}

/**
 * Search the catalogue for something to add to the list: films, series,
 * albums, tracks and the people behind them. Results stay on screen so several
 * can be added in a row.
 */
export function ListSearch({
  existing,
  onAdd,
}: {
  /** `media:<id>` / `person:<id>` of what the list already holds. */
  existing: Set<string>;
  onAdd: (subject: Subject) => Promise<void>;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);

  const term = cleanQuery(query);

  useEffect(() => {
    if (!isSearchable(term)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const [works, people] = await Promise.all([
          listsApi.searchMedia(term, controller.signal),
          listsApi.searchPeople(term, controller.signal),
        ]);
        setFound({ term, works: works.items, people: people.items });
      } catch (failure) {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term]);

  async function add(key: string, subject: Subject) {
    setAdding(key);
    setProblem(null);
    try {
      await onAdd(subject);
    } catch (failure) {
      setProblem({
        key,
        message:
          failure instanceof ApiError && failure.is(ListErrorCode.AlreadyInList)
            ? 'Already in this list.'
            : errorMessage(failure),
      });
    } finally {
      setAdding(null);
    }
  }

  const current = found?.term === term && isSearchable(term) ? found : null;
  const nothing = current && current.works.length === 0 && current.people.length === 0;

  function renderResult(
    key: string,
    leading: React.ReactNode,
    title: string,
    subtitle: string | null,
    subject: Subject,
  ) {
    const inList = existing.has(key);
    return (
      <li key={key} className="flex items-center gap-3 py-2.5">
        <div className="w-10 shrink-0">{leading}</div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{title}</p>
          {subtitle ? <p className="truncate text-xs text-subtle">{subtitle}</p> : null}
          {problem?.key === key ? (
            <p role="alert" className="text-xs text-danger">
              {problem.message}
            </p>
          ) : null}
        </div>
        {inList ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-success">
            <CheckIcon className="size-4" />
            In list
          </span>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            disabled={adding !== null}
            onClick={() => void add(key, subject)}
            aria-label={`Add ${title} to the list`}
          >
            <PlusIcon className="size-4" />
            {adding === key ? 'Adding…' : 'Add'}
          </Button>
        )}
      </li>
    );
  }

  return (
    <section
      aria-label="Add to this list"
      className="rounded-2xl bg-surface p-4 ring-1 ring-line sm:p-5"
    >
      <label htmlFor={id} className="text-sm font-medium">
        Add a film, series, album or person
      </label>
      <input
        id={id}
        type="search"
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search by title or name…"
        className="mt-2 h-11 w-full rounded-lg bg-surface px-3.5 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
      <div aria-live="polite" className="mt-1 min-h-5 text-xs text-subtle">
        {searching ? 'Searching…' : nothing ? `Nothing found for “${term}”.` : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {current && !nothing ? (
        <div className="mt-2 divide-y divide-line">
          {current.works.length > 0 ? (
            <ul aria-label="Works">
              {current.works.map((work) =>
                renderResult(
                  `media:${work.id}`,
                  <Artwork
                    seed={work.id}
                    kind={work.kind}
                    title={work.title}
                    src={work.posterUrl}
                    sizes="40px"
                    className="w-full"
                  />,
                  work.releaseYear ? `${work.title} (${work.releaseYear})` : work.title,
                  [KIND_LABEL[work.kind], work.byline].filter(Boolean).join(' · '),
                  { mediaId: work.id },
                ),
              )}
            </ul>
          ) : null}
          {current.people.length > 0 ? (
            <ul aria-label="People" className="pt-1">
              {current.people.map((person) =>
                renderResult(
                  `person:${person.id}`,
                  <Portrait seed={person.id} name={person.name} src={person.imageUrl} size="sm" />,
                  person.name,
                  person.kind === 'group'
                    ? 'Group'
                    : person.domain === 'music'
                      ? 'Artist'
                      : 'Person',
                  { personId: person.id },
                ),
              )}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
