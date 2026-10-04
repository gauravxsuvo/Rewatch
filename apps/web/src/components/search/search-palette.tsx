'use client';

import type { SearchResult } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Artwork, Portrait } from '@/components/media/artwork';
import { errorMessage } from '@/components/tracking/use-tracking';
import { ListIcon, SearchIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { fileSrc, mediaHref, personHref, profileHref } from '@/lib/media';
import { listHref } from '@/lib/lists';
import { cleanQuery, isSearchable, searchHref } from '@/lib/search';
import { searchApi } from './api';
import { Marked } from './marked';
import { Skeleton } from '@/components/ui/skeleton';

/** One row of the palette: where it leads and how it looks. */
interface Entry {
  key: string;
  group: string;
  href: string;
  title: string;
  detail: string | null;
  leading: React.ReactNode;
}

const GROUP_LIMIT = 4;

function entriesOf(result: SearchResult): Entry[] {
  return [
    ...result.works.map<Entry>((work) => ({
      key: `work:${work.id}`,
      group: 'Films, series & music',
      href: mediaHref(work.address),
      title: work.title,
      detail: [work.releaseYear, work.byline].filter(Boolean).join(' · ') || null,
      leading: (
        <Artwork
          seed={work.id}
          kind={work.kind}
          title={work.title}
          src={work.posterUrl}
          byline={work.byline}
          sizes="48px"
          className="w-9"
        />
      ),
    })),
    ...result.people.map<Entry>((person) => ({
      key: `person:${person.id}`,
      group: 'People',
      href: personHref(person),
      title: person.name,
      detail: person.domain === 'music' ? 'Artist' : 'Person',
      leading: <Portrait seed={person.id} name={person.name} src={person.imageUrl} size="sm" />,
    })),
    ...result.members.map<Entry>((member) => ({
      key: `member:${member.id}`,
      group: 'Members',
      href: profileHref(member.username),
      title: member.displayName ?? member.username,
      detail: `@${member.username}${member.isPrivate ? ' · Private' : ''}`,
      leading: (
        <Portrait
          seed={member.id}
          name={member.displayName ?? member.username}
          src={fileSrc(member.avatarUrl)}
          size="sm"
        />
      ),
    })),
    ...result.lists.map<Entry>((list) => ({
      key: `list:${list.id}`,
      group: 'Lists',
      href: listHref(list.owner.username, list.slug),
      title: list.title,
      detail: `by @${list.owner.username}`,
      leading: (
        <span className="grid size-9 place-items-center rounded-lg bg-surface-2 text-muted ring-1 ring-inset ring-line">
          <ListIcon className="size-4" />
        </span>
      ),
    })),
  ];
}

/**
 * The body of the palette: mounted only while it is open, so every opening starts empty.
 * A combobox (the input) controlling a listbox of results, grouped, with the last row
 * leading to the full search page.
 */
function PaletteBody({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ q: string; result: SearchResult } | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  // The row under the pointer becomes active only when the pointer really moves: browsers
  // also fire mousemove when the list changes under a pointer that is standing still.
  const pointer = useRef({ x: -1, y: -1 });
  const hover = (index: number, event: React.MouseEvent) => {
    if (pointer.current.x === event.clientX && pointer.current.y === event.clientY) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    setActive(index);
  };

  const q = cleanQuery(text);
  const searchable = isSearchable(q);

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const result = await searchApi.all(
          q,
          { types: ['works', 'people', 'members', 'lists'], limit: GROUP_LIMIT },
          controller.signal,
        );
        setFound({ q, result });
        setActive(0);
      } catch (failure) {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, searchable]);

  const current = searchable && found?.q === q ? found.result : null;
  const entries = useMemo(() => (current ? entriesOf(current) : []), [current]);
  // The last row always leads to the full page for what is typed.
  const total = entries.length + (searchable ? 1 : 0);
  const optionId = (index: number) => `${listId}-${index}`;

  function go(href: string) {
    onClose();
    router.push(href);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (total === 0) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((value) => (value + step + total) % total);
    } else if (event.key === 'Escape') {
      // A search field would clear itself on the first Escape; here it always closes.
      event.preventDefault();
      onClose();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!searchable) return;
      const entry = entries[active];
      go(entry ? entry.href : searchHref({ q }));
    }
  }

  const status = !searchable
    ? 'Type at least two letters.'
    : error
      ? error
      : searching && !current
        ? 'Searching…'
        : current && entries.length === 0
          ? `Nothing found for “${q}” on Rewatch yet. Press Enter to look in the wider catalog.`
          : '';

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-3 border-b border-line px-4">
        <SearchIcon className="size-5 text-muted" />
        <input
          ref={input}
          data-autofocus
          role="combobox"
          aria-expanded={searchable && total > 0}
          aria-controls={listId}
          aria-activedescendant={searchable && total > 0 ? optionId(active) : undefined}
          aria-autocomplete="list"
          aria-label="Search Rewatch"
          type="search"
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search films, series, music, people, lists…"
          className="h-14 min-w-0 flex-1 bg-transparent text-base placeholder:text-subtle focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        <kbd className="hidden rounded-md px-1.5 py-0.5 text-xs text-subtle ring-1 ring-inset ring-line sm:block">
          Esc
        </kbd>
      </div>

      <ul
        id={listId}
        role="listbox"
        aria-label="Results"
        className="max-h-[min(60dvh,28rem)] overflow-y-auto overscroll-contain py-2"
      >
        {searchable && searching && !current ? (
          <li role="presentation" aria-hidden className="space-y-1 px-4 py-2">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="flex items-center gap-3 py-1.5">
                <Skeleton className="h-12 w-9 shrink-0 rounded" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-1/2" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </li>
        ) : null}
        {entries.map((entry, index) => {
          const heading = index === 0 || entries[index - 1]!.group !== entry.group;
          return (
            <li key={entry.key} role="presentation">
              {heading ? (
                <p className="px-4 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-subtle">
                  {entry.group}
                </p>
              ) : null}
              <a
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                href={entry.href}
                onClick={(event) => {
                  event.preventDefault();
                  go(entry.href);
                }}
                onMouseMove={(event) => hover(index, event)}
                className={cn(
                  'flex items-center gap-3 px-4 py-2',
                  index === active ? 'bg-surface-2' : '',
                )}
              >
                <span className="flex w-9 shrink-0 justify-center">{entry.leading}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    <Marked text={entry.title} query={q} />
                  </span>
                  {entry.detail ? (
                    <span className="block truncate text-xs text-subtle">{entry.detail}</span>
                  ) : null}
                </span>
              </a>
            </li>
          );
        })}
        {searchable ? (
          <li
            role="presentation"
            className={entries.length > 0 ? 'mt-1 border-t border-line pt-1' : ''}
          >
            <a
              id={optionId(entries.length)}
              role="option"
              aria-selected={active === entries.length}
              href={searchHref({ q })}
              onClick={(event) => {
                event.preventDefault();
                go(searchHref({ q }));
              }}
              onMouseMove={(event) => hover(entries.length, event)}
              className={cn(
                'flex items-center gap-3 px-4 py-2.5 text-sm',
                active === entries.length ? 'bg-surface-2' : '',
              )}
            >
              <SearchIcon className="size-4 text-muted" />
              <span className="min-w-0 truncate">
                See all results for <span className="font-medium">“{q}”</span>
              </span>
              <span className="ml-auto text-xs text-subtle max-sm:hidden">Enter</span>
            </a>
          </li>
        ) : null}
      </ul>

      <p
        aria-live="polite"
        className={cn('px-4 pb-4 text-sm text-muted', status === '' && 'sr-only')}
      >
        {status ||
          (current ? `${entries.length} result${entries.length === 1 ? '' : 's'} shown` : '')}
      </p>
    </div>
  );
}

/**
 * The search button in the header, and the palette it opens: ⌘K (Ctrl+K) or `/` from
 * anywhere, a dialog with a combobox over grouped results.
 */
export function SearchLauncher({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((value) => !value);
      } else if (
        event.key === '/' &&
        !typing &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        event.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      element.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search"
        aria-keyshortcuts="Control+K Meta+K /"
        className={cn(
          'inline-flex h-9 items-center gap-2 rounded-full px-2.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg sm:h-10 sm:w-full sm:max-w-md sm:gap-3 sm:bg-surface sm:px-4 sm:ring-1 sm:ring-inset sm:ring-line sm:hover:ring-line-strong',
          className,
        )}
      >
        <SearchIcon className="size-5" />
        <span className="hidden truncate sm:inline">Search films, series, music…</span>
        <kbd className="ml-auto hidden rounded-md px-1.5 py-0.5 text-xs text-subtle ring-1 ring-inset ring-line lg:inline">
          ⌘K
        </kbd>
      </button>
      <dialog
        ref={dialog}
        aria-label="Search"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}
        className="mx-auto mt-[8dvh] w-[calc(100%-1.5rem)] max-w-xl overflow-hidden rounded-2xl bg-surface p-0 text-fg shadow-2xl ring-1 ring-line backdrop:bg-black/55 max-sm:mt-3"
      >
        {open ? <PaletteBody onClose={() => setOpen(false)} /> : null}
      </dialog>
    </>
  );
}
