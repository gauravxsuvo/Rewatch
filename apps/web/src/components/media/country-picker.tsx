'use client';

import { useRouter } from 'next/navigation';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { Marked } from '@/components/search/marked';
import { CheckIcon, ChevronDownIcon, CloseIcon, SearchIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import {
  countryEntries,
  countrySections,
  rememberCountry,
  searchCountries,
  type CountryEntry,
} from '@/lib/country';
import { countryName } from '@/lib/media';

/** How far the arrows go with Page Up and Page Down. */
const PAGE = 8;

/**
 * Which country the offers are for. Every country can be chosen: the ones this title is on offer
 * in come first, and a search box finds the rest by name, by what people call them ("UK",
 * "Holland") or by code. A choice is remembered in a cookie (it is a preference, not an account
 * setting) and the page is read again for it.
 *
 * On a phone the list is a sheet near the top of the screen, so the keyboard that the search
 * box brings up never covers it.
 */
export function CountryPicker({ current, options }: { current: string; options: string[] }) {
  const router = useRouter();
  const id = useId();
  const [pending, startTransition] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const opened = useRef(false);
  const [open, setOpen] = useState(false);
  const [upward, setUpward] = useState(false);
  // Where the sheet starts on a phone: just under the bar across the top, however tall it is.
  const [sheetTop, setSheetTop] = useState(80);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const entries = useMemo(() => countryEntries(current, options), [current, options]);
  const browse = useMemo(() => countrySections(entries), [entries]);
  const typed = query.trim().length > 0;
  // What is on screen, in order: the sections while nothing is typed, else what the search finds.
  const sections = typed ? null : browse;
  const visible: CountryEntry[] = useMemo(
    () => (typed ? searchCountries(entries, query) : browse.flatMap((section) => section.entries)),
    [typed, entries, query, browse],
  );
  const position = useMemo(
    () => new Map(visible.map((entry, index) => [entry.code, index])),
    [visible],
  );
  const optionId = (index: number) => `${id}-option-${index}`;

  function openPicker() {
    const box = trigger.current?.getBoundingClientRect();
    if (box) {
      // Open upward when the room below is short and there is more above.
      const below = window.innerHeight - box.bottom;
      setUpward(below < 360 && box.top > below);
    }
    const bar = document.querySelector('header.sticky')?.getBoundingClientRect();
    if (bar) setSheetTop(Math.round(Math.max(0, bar.bottom) + 8));
    opened.current = true;
    setQuery('');
    // The country chosen now is the one the list opens on.
    const start = browse.flatMap((section) => section.entries).findIndex((e) => e.code === current);
    setActive(Math.max(0, start));
    setOpen(true);
  }

  function close(refocus = false) {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }

  function choose(entry: CountryEntry | undefined) {
    if (!entry) return;
    close(true);
    if (entry.code === current) return;
    rememberCountry(entry.code);
    startTransition(() => router.refresh());
  }

  // On a computer the search box is ready to type in. On a touch screen it is not, so that the
  // keyboard does not appear before it is asked for.
  useEffect(() => {
    if (open && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      field.current?.focus();
    }
  }, [open]);

  // A press outside puts it away.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  // Keep the highlighted country in view inside the list (the page itself never scrolls for it).
  // The first time, the country chosen now is brought to the middle.
  useEffect(() => {
    const box = list.current;
    const row = open ? document.getElementById(optionId(active)) : null;
    if (!box || !row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (opened.current) {
      box.scrollTop = top - box.clientHeight / 2 + row.offsetHeight / 2;
      opened.current = false;
    } else if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
    // optionId is derived from id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active, id, visible]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const last = visible.length - 1;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActive((index) => Math.min(last, index + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActive((index) => Math.max(0, index - 1));
        break;
      case 'PageDown':
        event.preventDefault();
        setActive((index) => Math.min(last, index + PAGE));
        break;
      case 'PageUp':
        event.preventDefault();
        setActive((index) => Math.max(0, index - PAGE));
        break;
      case 'Enter':
        event.preventDefault();
        choose(visible[active]);
        break;
      case 'Escape':
        event.preventDefault();
        // First the text goes, then the list.
        if (query) {
          setQuery('');
          setActive(0);
        } else close(true);
        break;
      case 'Tab':
        close();
        break;
    }
  }

  const row = (entry: CountryEntry) => {
    const index = position.get(entry.code) ?? 0;
    const chosen = entry.code === current;
    return (
      <li
        key={entry.code}
        id={optionId(index)}
        role="option"
        aria-selected={chosen}
        onPointerEnter={() => setActive(index)}
        // The search box keeps the focus: it is the one holding the keys.
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => choose(entry)}
        className={cn(
          'flex cursor-pointer items-center justify-between gap-4 rounded-lg px-3 py-2 text-sm',
          index === active && 'bg-surface-2',
        )}
      >
        <span className={cn('min-w-0', chosen && 'font-medium')}>
          <Marked text={entry.label} query={query} />
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {typed && entry.offers ? <span className="text-xs text-subtle">Available</span> : null}
          {chosen ? <CheckIcon className="size-4 text-accent" /> : <span className="size-4" />}
        </span>
      </li>
    );
  };

  return (
    <div ref={root} className="relative flex items-center gap-2 text-sm text-muted">
      <span aria-hidden>In</span>
      <button
        ref={trigger}
        type="button"
        aria-label={`Country: ${countryName(current)}. Change`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        // Not disabled while the page is read again: a disabled button drops the keyboard's place.
        aria-busy={pending}
        onClick={() => (open ? close() : openPicker())}
        className={cn(
          'inline-flex h-9 items-center justify-between gap-3 rounded-lg bg-surface px-3 text-left text-sm text-fg ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
          pending && 'opacity-60',
          open ? 'ring-line-strong' : 'ring-line hover:ring-line-strong',
        )}
      >
        <span className="truncate">{countryName(current)}</span>
        <ChevronDownIcon
          className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')}
        />
      </button>

      {open ? (
        <>
          <div
            aria-hidden
            onClick={() => close(true)}
            className="fixed inset-0 z-20 bg-black/40 sm:hidden"
          />
          <div
            id={id}
            role="dialog"
            aria-label="Choose a country"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && event.target !== field.current) close(true);
            }}
            style={{ '--sheet-top': `${sheetTop}px` } as CSSProperties}
            className={cn(
              'fixed inset-x-3 top-[var(--sheet-top)] z-30 flex max-h-[min(26rem,52dvh)] flex-col rounded-2xl bg-surface p-3 text-fg shadow-2xl ring-1 ring-line',
              'sm:absolute sm:inset-x-auto sm:right-0 sm:w-80 sm:max-h-[min(26rem,60dvh)]',
              upward ? 'sm:bottom-full sm:top-auto sm:mb-2' : 'sm:top-full sm:mt-2',
            )}
          >
            <div className="mb-2 flex items-center justify-between px-1 sm:hidden">
              <p className="font-display text-xl">Country</p>
              <button
                type="button"
                onClick={() => close(true)}
                aria-label="Close the country list"
                className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
              >
                <CloseIcon className="size-5" />
              </button>
            </div>

            <div className="relative">
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle"
              />
              <input
                ref={field}
                type="text"
                role="combobox"
                aria-label="Search countries"
                aria-expanded
                aria-controls={`${id}-list`}
                aria-activedescendant={visible.length > 0 ? optionId(active) : undefined}
                aria-autocomplete="list"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                placeholder="Search countries"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
                className="h-10 w-full rounded-lg bg-bg pl-9 pr-9 text-sm ring-1 ring-inset ring-line placeholder:text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Clear the search"
                  onClick={() => {
                    setQuery('');
                    setActive(0);
                    field.current?.focus();
                  }}
                  className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
                >
                  <CloseIcon className="size-4" />
                </button>
              ) : null}
            </div>

            <p role="status" className="sr-only">
              {visible.length === 0
                ? 'No countries found'
                : `${visible.length} ${visible.length === 1 ? 'country' : 'countries'}`}
            </p>

            <ul
              ref={list}
              id={`${id}-list`}
              role="listbox"
              aria-label="Countries"
              className="relative mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain"
            >
              {visible.length === 0 ? (
                <li role="presentation" className="px-3 py-6 text-center text-sm text-muted">
                  No country called &ldquo;{query.trim()}&rdquo;.
                </li>
              ) : sections ? (
                sections.map((section, at) => (
                  <li key={at} role="presentation">
                    {section.heading ? (
                      <p className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-subtle">
                        {section.heading}
                      </p>
                    ) : null}
                    <ul role="presentation" className="space-y-0.5">
                      {section.entries.map(row)}
                    </ul>
                  </li>
                ))
              ) : (
                visible.map(row)
              )}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}
