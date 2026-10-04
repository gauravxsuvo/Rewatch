'use client';

import { IMPORT_MAX_ITEMS, type ImportProgress, type ImportState } from '@rewatch/contracts';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button, ButtonLink } from '@/components/ui/button';
import {
  AlertIcon,
  CheckCircleIcon,
  FileTextIcon,
  NextArrow,
  UploadIcon,
} from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import {
  FILE_KIND_LABEL,
  buildItems,
  payloadSize,
  readFiles,
  type BuildOptions,
  type FileKind,
  type LetterboxdFile,
} from '@/lib/letterboxd';
import { profileHref } from '@/lib/media';
import { importApi } from './import-api';

/** How often a running import is asked how far it has got. */
const POLL_MS = 2000;
/** The API refuses a request bigger than this; say so before sending a few megabytes. */
const MAX_BYTES = 7.5 * 1024 * 1024;

const number = (value: number) => value.toLocaleString('en');
const isOpen = (progress: ImportProgress | null) =>
  progress?.status === 'queued' || progress?.status === 'running';

const REASON: Record<string, string> = {
  not_found: 'Not found',
  not_trackable: 'Cannot be added to a diary',
  unavailable: 'The catalog could not be reached',
  error: 'Something went wrong',
};

const UNKNOWN_CHOICES: Array<{ kind: FileKind | 'skip'; label: string }> = [
  { kind: 'watched', label: 'Films I have watched' },
  { kind: 'watchlist', label: 'My watchlist' },
  { kind: 'likes', label: 'Films I like' },
  { kind: 'skip', label: 'Leave it out' },
];

const OPTIONS: Array<{ key: keyof BuildOptions; label: string; hint: string }> = [
  { key: 'reviews', label: 'Reviews', hint: 'They appear on your profile, next to the films.' },
  { key: 'watchlist', label: 'Watchlist', hint: 'They join your backlog, in the same order.' },
  { key: 'likes', label: 'Liked films', hint: 'Marked with a heart.' },
];

/**
 * Importing from Letterboxd: the person picks their export (the ZIP, or the CSV files), sees what
 * is in it, and starts the import. The files are read here; Rewatch receives one row per film,
 * finds each one (adding it from the wider catalog when it is missing) and applies the history in
 * the background, so the page can be left. It shows how far the import has got, and afterwards
 * which films could not be found.
 */
export function LetterboxdImport({
  initial,
  username,
}: {
  initial: ImportState;
  username: string;
}) {
  const [state, setState] = useState(initial);
  const [files, setFiles] = useState<LetterboxdFile[] | null>(null);
  const [options, setOptions] = useState<BuildOptions>({
    reviews: true,
    watchlist: true,
    likes: true,
  });
  const [reading, setReading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const current = state.import;
  const running = isOpen(current);

  // While an import runs, ask how far it has got.
  useEffect(() => {
    if (!running) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const next = await importApi.latest();
        if (active) setState(next);
      } catch {
        // A missed answer is not worth a message; the next one tries again.
      }
    }, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [running]);

  const built = useMemo(() => (files ? buildItems(files, options) : null), [files, options]);
  const size = useMemo(() => (built ? payloadSize(built.items) : 0), [built]);

  async function choose(list: File[]) {
    if (list.length === 0) return;
    setError(null);
    setReading(true);
    try {
      const read = await readFiles(list);
      if (read.length === 0) {
        setError(
          'None of those files look like a Letterboxd export. Pick the ZIP from Letterboxd, or its CSV files (ratings, diary, watched…).',
        );
        return;
      }
      setFiles((existing) => [...(existing ?? []), ...read]);
    } catch (failure) {
      setError(`That file could not be read (${errorMessage(failure)}).`);
    } finally {
      setReading(false);
    }
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    void choose([...event.dataTransfer.files]);
  }

  function setKind(index: number, kind: FileKind | 'skip') {
    setFiles((existing) =>
      existing
        ? existing.map((file, at) =>
            at === index ? { ...file, kind: kind === 'skip' ? null : kind } : file,
          )
        : existing,
    );
  }

  async function start() {
    if (!built || starting) return;
    setError(null);
    setStarting(true);
    try {
      const progress = await importApi.start(built.items);
      setState({ import: progress, unmatched: [] });
      setFiles(null);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setStarting(false);
    }
  }

  async function cancel() {
    if (!current || cancelling) return;
    setCancelling(true);
    try {
      setState(await importApi.cancel(current.id));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setCancelling(false);
    }
  }

  const tooMany = built !== null && built.items.length > IMPORT_MAX_ITEMS;
  const tooBig = size > MAX_BYTES;

  return (
    <div className="flex flex-col gap-8">
      {error ? <Notice tone="danger">{error}</Notice> : null}

      {running && current ? (
        <Progress progress={current} onCancel={() => void cancel()} cancelling={cancelling} />
      ) : (
        <>
          {current ? <Result state={state} username={username} /> : null}

          {files === null ? (
            <>
              <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-relaxed text-muted marker:text-subtle">
                <li>
                  On Letterboxd, open <strong className="font-medium text-fg">Settings</strong>,
                  then <strong className="font-medium text-fg">Import &amp; Export</strong>.
                </li>
                <li>
                  Choose <strong className="font-medium text-fg">Export your data</strong> and
                  download the ZIP file they send you.
                </li>
                <li>Drop that file here. You can also pick the CSV files from inside it.</li>
              </ol>

              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={cn(
                  'flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center transition-colors',
                  dragging ? 'border-accent bg-accent/5' : 'border-line-strong',
                )}
              >
                <UploadIcon className="size-8 text-muted" />
                <p className="font-medium">
                  {reading ? 'Reading your files…' : 'Drop your Letterboxd export here'}
                </p>
                <p className="text-sm text-muted">A .zip, or the .csv files from it.</p>
                <input
                  ref={picker}
                  type="file"
                  accept=".zip,.csv,application/zip,text/csv"
                  multiple
                  className="sr-only"
                  aria-label="Choose your Letterboxd export"
                  onChange={(event) => {
                    void choose([...(event.target.files ?? [])]);
                    event.target.value = '';
                  }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={reading}
                  onClick={() => picker.current?.click()}
                >
                  Choose files
                </Button>
              </div>
            </>
          ) : built ? (
            <div className="flex flex-col gap-6">
              <div>
                <h3 className="font-medium">What we found</h3>
                <ul className="mt-3 divide-y divide-line rounded-xl ring-1 ring-inset ring-line">
                  {files.map((file, index) => (
                    <li
                      key={`${file.name}:${index}`}
                      className="flex items-center gap-3 px-4 py-3 text-sm"
                    >
                      <FileTextIcon className="size-5 shrink-0 text-muted" />
                      <span className="min-w-0 flex-1 truncate" title={file.name}>
                        {file.name.split('/').pop()}
                      </span>
                      {file.kind ? (
                        <span className="shrink-0 text-muted">
                          {FILE_KIND_LABEL[file.kind]} ({number(file.rows.length)})
                        </span>
                      ) : (
                        <label className="flex shrink-0 items-center gap-2 text-muted">
                          <span>This file is</span>
                          <select
                            value="choose"
                            onChange={(event) =>
                              setKind(index, event.target.value as FileKind | 'skip')
                            }
                            className="h-8 rounded-full bg-surface px-3 text-sm text-fg ring-1 ring-inset ring-line"
                          >
                            <option value="choose" disabled>
                              Choose…
                            </option>
                            {UNKNOWN_CHOICES.map((choice) => (
                              <option key={choice.kind} value={choice.kind}>
                                {choice.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <fieldset>
                <legend className="font-medium">What to bring over</legend>
                <p className="mt-1 text-sm text-muted">
                  Ratings, diary entries and watched films always come. What you have already rated
                  or logged on Rewatch is kept as it is.
                </p>
                <div className="mt-3 flex flex-col gap-3">
                  {OPTIONS.map((option) => (
                    <label key={option.key} className="flex items-start gap-3 text-sm">
                      <input
                        type="checkbox"
                        checked={options[option.key]}
                        onChange={(event) =>
                          setOptions((existing) => ({
                            ...existing,
                            [option.key]: event.target.checked,
                          }))
                        }
                        className="mt-0.5 size-4 accent-[var(--accent)]"
                      />
                      <span>
                        <span className="font-medium">{option.label}</span>
                        <span className="block text-muted">{option.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="rounded-xl bg-surface-2 px-4 py-3 text-sm">
                <p className="font-medium">
                  {built.items.length === 0
                    ? 'Nothing to import yet.'
                    : `${number(built.items.length)} ${built.items.length === 1 ? 'film' : 'films'} ready to import`}
                </p>
                {built.items.length > 0 ? (
                  <p className="mt-1 text-muted">
                    {[
                      built.counts.ratings > 0 ? `${number(built.counts.ratings)} ratings` : null,
                      built.counts.diary > 0 ? `${number(built.counts.diary)} diary entries` : null,
                      built.counts.reviews > 0 ? `${number(built.counts.reviews)} reviews` : null,
                      built.counts.watchlist > 0
                        ? `${number(built.counts.watchlist)} on your watchlist`
                        : null,
                      built.counts.likes > 0 ? `${number(built.counts.likes)} liked` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                ) : null}
              </div>

              {tooMany ? (
                <Notice tone="danger">
                  That is {number(built.items.length)} films, and one import takes up to{' '}
                  {number(IMPORT_MAX_ITEMS)}. Pick fewer files and import the rest afterwards.
                </Notice>
              ) : null}
              {tooBig && !tooMany ? (
                <Notice tone="danger">
                  This is too much to send in one go. Turn off reviews above, or pick fewer files.
                </Notice>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  onClick={() => void start()}
                  disabled={starting || built.items.length === 0 || tooMany || tooBig}
                >
                  {starting ? 'Starting…' : 'Start import'}
                </Button>
                <Button variant="ghost" onClick={() => setFiles(null)} disabled={starting}>
                  Start over
                </Button>
                <Button variant="ghost" onClick={() => picker.current?.click()} disabled={starting}>
                  Add more files
                </Button>
                <input
                  ref={picker}
                  type="file"
                  accept=".zip,.csv,application/zip,text/csv"
                  multiple
                  className="sr-only"
                  aria-label="Add more files"
                  onChange={(event) => {
                    void choose([...(event.target.files ?? [])]);
                    event.target.value = '';
                  }}
                />
              </div>
              <p className="text-xs text-subtle">
                Your files are read in your browser. Only the films, with your ratings and dates,
                are sent to Rewatch. You can leave this page once the import has started.
              </p>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/** How far a running import has got. */
function Progress({
  progress,
  onCancel,
  cancelling,
}: {
  progress: ImportProgress;
  onCancel: () => void;
  cancelling: boolean;
}) {
  const share = progress.total === 0 ? 0 : Math.round((progress.processed / progress.total) * 100);
  return (
    <div className="rounded-2xl p-6 ring-1 ring-inset ring-line">
      <p className="font-medium">
        {progress.status === 'queued' ? 'Waiting for its turn…' : 'Importing your films…'}
      </p>
      <p className="mt-1 text-sm text-muted">
        {number(progress.processed)} of {number(progress.total)} done. Films Rewatch does not have
        yet are being added, so this can take a while. You can leave this page; it carries on.
      </p>
      <div
        role="progressbar"
        aria-label="Import progress"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.processed}
        className="mt-5 h-2 overflow-hidden rounded-full bg-surface-2"
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-500"
          style={{ width: `${Math.max(share, progress.processed > 0 ? 2 : 0)}%` }}
        />
      </div>
      <p className="mt-3 text-sm text-muted">
        {number(progress.imported)} imported
        {progress.added > 0 ? `, ${number(progress.added)} of them new to Rewatch` : ''}
        {progress.notFound > 0 ? ` · ${number(progress.notFound)} not found` : ''}
      </p>
      <div className="mt-5">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={cancelling}>
          {cancelling ? 'Stopping…' : 'Stop the import'}
        </Button>
      </div>
    </div>
  );
}

/** How the latest import ended, and the films that did not make it. */
function Result({ state, username }: { state: ImportState; username: string }) {
  const progress = state.import!;
  const ok = progress.status === 'done';
  return (
    <div className="rounded-2xl p-6 ring-1 ring-inset ring-line">
      <div className="flex items-start gap-3">
        {ok ? (
          <CheckCircleIcon className="mt-0.5 size-6 shrink-0 text-success" />
        ) : (
          <AlertIcon className="mt-0.5 size-6 shrink-0 text-muted" />
        )}
        <div className="min-w-0">
          <p className="font-medium">
            {ok
              ? 'Your import is finished'
              : progress.status === 'cancelled'
                ? 'The import was stopped'
                : 'The import stopped early'}
          </p>
          <p className="mt-1 text-sm text-muted">
            {number(progress.imported)} {progress.imported === 1 ? 'film was' : 'films were'}{' '}
            imported
            {progress.added > 0 ? `, ${number(progress.added)} of them new to Rewatch` : ''}.
            {progress.notFound + progress.failed > 0
              ? ` ${number(progress.notFound + progress.failed)} could not be imported.`
              : ''}
          </p>
          {progress.imported > 0 ? (
            <div className="mt-4 flex flex-wrap gap-3">
              <ButtonLink href={profileHref(username, 'diary')} size="sm">
                Open your diary
              </ButtonLink>
              <ButtonLink href={profileHref(username, 'ratings')} size="sm" variant="secondary">
                See your ratings
              </ButtonLink>
            </div>
          ) : null}
        </div>
      </div>

      {state.unmatched.length > 0 ? (
        <details className="mt-5 border-t border-line pt-4">
          <summary className="cursor-pointer text-sm font-medium">
            Films that could not be imported ({number(state.unmatched.length)}
            {progress.notFound + progress.failed > state.unmatched.length ? '+' : ''})
          </summary>
          <ul className="mt-3 divide-y divide-line text-sm">
            {state.unmatched.map((film, index) => (
              <li
                key={`${film.name}:${film.year}:${index}`}
                className="flex items-center gap-3 py-2"
              >
                <span className="min-w-0 flex-1 truncate">
                  {film.name}
                  {film.year ? <span className="text-subtle"> ({film.year})</span> : null}
                </span>
                <span className="shrink-0 text-xs text-subtle">
                  {REASON[film.reason] ?? film.reason}
                </span>
                <Link
                  href={`/search?q=${encodeURIComponent(film.name)}`}
                  className="shrink-0 text-xs font-medium text-accent underline underline-offset-4"
                >
                  Search <NextArrow />
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
