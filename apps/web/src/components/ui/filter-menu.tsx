'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDownIcon, CloseIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';

/**
 * A filter shown as a pill ("Order: Newest") that opens a panel of choices. The choices are
 * ordinary links the server renders, so filtering needs no script; this only opens and closes
 * the panel. It is filled in while the filter is set to something other than its default.
 * On a phone the panel is a sheet at the foot of the screen.
 */
export function FilterMenu({
  label,
  value,
  active,
  children,
}: {
  label: string;
  /** What is chosen now, in a word or two. */
  value: string;
  /** The filter is set to something other than its default. */
  active: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'inline-flex h-10 items-center gap-1.5 rounded-full pl-4 pr-3 text-sm font-medium ring-1 ring-inset transition-colors',
          active ? 'bg-fg text-bg ring-fg' : 'bg-surface text-fg ring-line hover:ring-line-strong',
        )}
      >
        <span className={active ? 'opacity-70' : 'text-muted'}>{label}</span>
        <span>{value}</span>
        <ChevronDownIcon
          className={cn('size-4 opacity-70 transition-transform', open && 'rotate-180')}
        />
      </button>

      {open ? (
        <>
          <div
            aria-hidden
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-20 bg-black/40 sm:hidden"
          />
          <div
            id={id}
            onClick={(event) => {
              // Choosing something (a link) is the end of the conversation.
              if ((event.target as HTMLElement).closest('a')) setOpen(false);
            }}
            className="fixed inset-x-3 bottom-[4.5rem] z-30 max-h-[calc(100dvh-10rem)] overflow-y-auto rounded-2xl bg-surface p-4 shadow-2xl ring-1 ring-line sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-0 sm:top-full sm:mt-2 sm:w-max sm:max-w-[min(90vw,38rem)] sm:max-h-[min(70dvh,32rem)]"
          >
            <div className="mb-4 flex items-center justify-between sm:hidden">
              <p className="font-display text-xl">{label}</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={`Close ${label.toLowerCase()} filter`}
                className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
              >
                <CloseIcon className="size-5" />
              </button>
            </div>
            {children}
          </div>
        </>
      ) : null}
    </div>
  );
}
