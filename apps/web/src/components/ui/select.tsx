'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { CheckIcon, ChevronDownIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** A short second line under the label. */
  hint?: string;
  disabled?: boolean;
}

interface Placement {
  left: number;
  width: number;
  maxHeight: number;
  /** Distance from the top of the screen, or from the bottom when the list opens upward. */
  top?: number;
  bottom?: number;
}

const GAP = 6;
const EDGE = 12;

/**
 * A drop-in for the browser's own select, drawn like the rest of the app: the open list is a
 * rounded panel with the current choice ticked. It keeps what a select gives you: a label
 * through `htmlFor`, arrow keys, Home and End, typing to jump, Enter and Escape. The list is
 * positioned on screen rather than inside its parent, so a dialog never clips it.
 */
export function Select<T extends string>({
  id,
  value,
  onChange,
  options,
  disabled = false,
  placeholder = 'Choose',
  size = 'md',
  className,
  ...aria
}: {
  id?: string;
  value: T | null;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  disabled?: boolean;
  /** Shown while `value` matches no option (or is null). */
  placeholder?: string;
  size?: 'sm' | 'md';
  className?: string;
  'aria-label'?: string;
}) {
  const fallbackId = useId();
  const triggerId = id ?? fallbackId;
  const listId = `${triggerId}-list`;
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [active, setActive] = useState(0);
  const open = placement !== null;

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];
  const optionId = (index: number) => `${triggerId}-option-${index}`;

  const step = (from: number, direction: 1 | -1) => {
    for (let index = from + direction; index >= 0 && index < options.length; index += direction) {
      if (!options[index]!.disabled) return index;
    }
    return from;
  };
  const firstEnabled = () => step(-1, 1);
  const lastEnabled = () => step(options.length, -1);

  function openList(at?: number) {
    const button = trigger.current;
    if (!button || disabled || open) return;
    const box = button.getBoundingClientRect();
    const below = window.innerHeight - box.bottom - GAP - EDGE;
    const above = box.top - GAP - EDGE;
    const wanted = Math.min(options.length * 44 + 12, 320);
    const up = below < wanted && above > below;
    const width = Math.max(box.width, 176);
    setPlacement({
      left: Math.max(EDGE, Math.min(box.left, window.innerWidth - width - EDGE)),
      width,
      maxHeight: Math.max(120, up ? above : below),
      ...(up ? { bottom: window.innerHeight - box.top + GAP } : { top: box.bottom + GAP }),
    });
    setActive(at ?? (selectedIndex >= 0 ? selectedIndex : firstEnabled()));
  }

  function close(refocus = false) {
    setPlacement(null);
    if (refocus) trigger.current?.focus();
  }

  function choose(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    if (option.value !== value) onChange(option.value);
    close(true);
  }

  // While it is open: a press or a scroll anywhere else, or a resize, puts it away.
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      const target = event.target as Node;
      if (list.current?.contains(target) || trigger.current?.contains(target)) return;
      setPlacement(null);
    };
    const resize = () => setPlacement(null);
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', resize);
    };
  }, [open]);

  // Keep the highlighted option in view as the arrows move it.
  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
    // optionId is derived from triggerId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active, triggerId]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    const { key } = event;
    if (!open) {
      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ') {
        event.preventDefault();
        openList();
      }
      return;
    }
    if (key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (key === 'Tab') {
      close();
    } else if (key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => step(index, 1));
    } else if (key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => step(index, -1));
    } else if (key === 'Home') {
      event.preventDefault();
      setActive(firstEnabled());
    } else if (key === 'End') {
      event.preventDefault();
      setActive(lastEnabled());
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      choose(active);
    } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Typing a few letters jumps to the option that starts with them.
      const now = Date.now();
      const buffer = typed.current;
      buffer.text = now - buffer.at > 700 ? key.toLowerCase() : buffer.text + key.toLowerCase();
      buffer.at = now;
      const match = options.findIndex(
        (option) => !option.disabled && option.label.toLowerCase().startsWith(buffer.text),
      );
      if (match >= 0) setActive(match);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(active) : undefined}
        aria-label={aria['aria-label']}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKeyDown}
        className={cn(
          'inline-flex items-center justify-between gap-3 rounded-lg bg-surface px-3 text-left text-sm ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-60',
          size === 'sm' ? 'h-9' : 'h-10',
          open ? 'ring-line-strong' : 'ring-line hover:ring-line-strong',
          className,
        )}
      >
        <span className={cn('truncate', !selected && 'text-subtle')}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDownIcon
          className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')}
        />
      </button>

      {placement ? (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-labelledby={triggerId}
          style={placement}
          className="fixed z-50 overflow-y-auto rounded-xl bg-surface p-1.5 shadow-2xl ring-1 ring-line"
        >
          {options.map((option, index) => {
            const current = index === selectedIndex;
            return (
              <li
                key={option.value}
                id={optionId(index)}
                role="option"
                aria-selected={current}
                aria-disabled={option.disabled || undefined}
                onPointerEnter={() => !option.disabled && setActive(index)}
                // Keep focus on the trigger: it is the one holding the keys.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
                className={cn(
                  'flex cursor-pointer items-center justify-between gap-6 rounded-lg px-3 py-2 text-sm',
                  index === active && 'bg-surface-2',
                  option.disabled && 'cursor-not-allowed opacity-50',
                )}
              >
                <span className="min-w-0">
                  <span className={cn('block truncate', current && 'font-medium')}>
                    {option.label}
                  </span>
                  {option.hint ? (
                    <span className="block truncate text-xs text-subtle">{option.hint}</span>
                  ) : null}
                </span>
                {current ? <CheckIcon className="size-4 shrink-0 text-accent" /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}
