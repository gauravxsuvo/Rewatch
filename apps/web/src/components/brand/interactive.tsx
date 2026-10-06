'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { RepeatIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { EASINGS } from '@/lib/brand/brand';

/** Copies text; true when it worked (older browsers and some embedded views refuse the clipboard). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;opacity:0;left:-999px;top:0';
    document.body.appendChild(field);
    field.select();
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    field.remove();
    return ok;
  }
}

/** A button that copies something and says so for a moment. */
function useCopy(text: string) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  async function copy() {
    setState((await copyText(text)) ? 'copied' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 1600);
  }
  return { state, copy };
}

/** A colour: click to copy its value. */
export function Swatch({
  name,
  hex,
  note,
  ink,
}: {
  name: string;
  hex: string;
  note: string;
  ink: string;
}) {
  const { state, copy } = useCopy(hex);
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`Copy ${name}, ${hex}`}
      className="grid min-h-40 w-full content-between rounded-2xl p-4 text-left ring-1 ring-inset ring-fg/20 transition-transform duration-200 hover:-translate-y-0.5"
      style={{ background: hex, color: ink }}
    >
      <span>
        <span className="block font-display text-2xl leading-tight">{name}</span>
        <span className="mt-0.5 block text-sm opacity-85">{note}</span>
      </span>
      <span className="text-sm font-medium tabular-nums">
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy' : hex}
      </span>
    </button>
  );
}

/** A step of the ground, as a button that copies its value. */
export function StepButton({ name, hex, ink }: { name: string; hex: string; ink: string }) {
  const { state, copy } = useCopy(hex);
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`Copy ${name}, ${hex}`}
      className="px-3 pb-3 pt-10 text-left text-xs font-medium"
      style={{ background: hex, color: ink }}
    >
      <b className="block text-[13px] font-medium">{name}</b>
      {state === 'copied' ? 'Copied' : hex}
    </button>
  );
}

export function CopyTokens({ css }: { css: string }) {
  const { state, copy } = useCopy(css);
  return (
    <button
      type="button"
      onClick={copy}
      className="inline-flex h-8 items-center rounded-full bg-surface-2 px-3.5 text-sm font-medium text-fg ring-1 ring-inset ring-line transition-colors hover:ring-line-strong"
    >
      {state === 'copied'
        ? 'Copied'
        : state === 'failed'
          ? 'Select and copy'
          : 'Copy the CSS variables'}
    </button>
  );
}

/**
 * A panel with a soft ember light across the top. Pressing it plays what it holds again: the
 * children are mounted afresh, so their CSS animations start over. The drawing itself is passed in
 * from the server (`LogoBuild`, `IconBuild`), so no path data is sent to the browser twice.
 */
export function ReplayStage({
  className,
  label,
  hint = true,
  children,
}: {
  className?: string;
  label: string;
  hint?: boolean;
  children: ReactNode;
}) {
  const [run, setRun] = useState(0);
  return (
    <button
      type="button"
      onClick={() => setRun((n) => n + 1)}
      aria-label={label}
      className={cn(
        'relative grid w-full place-items-center overflow-hidden rounded-[2rem] bg-surface ring-1 ring-inset ring-line',
        className,
      )}
    >
      <span
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 0%, color-mix(in oklab, var(--accent) 10%, transparent), transparent 70%)',
        }}
      />
      <Fragment key={run}>{children}</Fragment>
      {hint ? (
        <span className="absolute bottom-3.5 right-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted">
          <RepeatIcon className="size-[1.1em]" /> Replay
        </span>
      ) : null}
    </button>
  );
}

/** The four curves, each with a dot that travels along its own. */
export function EasingDemo() {
  const [go, setGo] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  function play() {
    if (timer.current) clearTimeout(timer.current);
    setGo(false);
    // one frame at rest, so the dot can start from the left again
    requestAnimationFrame(() => requestAnimationFrame(() => setGo(true)));
    timer.current = setTimeout(() => setGo(false), 1900);
  }
  return (
    <div className="grid gap-4">
      <div>
        <button
          type="button"
          onClick={play}
          className="inline-flex h-8 items-center gap-2 rounded-full bg-surface-2 px-3.5 text-sm font-medium ring-1 ring-inset ring-line transition-colors hover:ring-line-strong"
        >
          <RepeatIcon className="size-4" /> Play all four
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {EASINGS.map((easing) => {
          const [x1, y1, x2, y2] = easing.curve;
          const css = `cubic-bezier(${easing.curve.join(', ')})`;
          return (
            <div
              key={easing.name}
              className="grid gap-3 rounded-2xl p-4 ring-1 ring-inset ring-line"
            >
              <svg viewBox="-6 -6 112 112" aria-hidden className="h-auto max-h-36 w-full">
                <path
                  d="M0 100H100M0 0V100"
                  stroke="var(--line-strong)"
                  fill="none"
                  strokeWidth={1}
                />
                <path
                  d={`M0 100C${x1 * 100} ${100 - y1 * 100} ${x2 * 100} ${100 - y2 * 100} 100 0`}
                  stroke="var(--accent)"
                  fill="none"
                  strokeWidth={3}
                />
              </svg>
              <div className="relative h-7 rounded-full bg-surface-2">
                <i
                  className="absolute top-1 size-5 rounded-full bg-accent"
                  style={{
                    left: go ? 'calc(100% - 1.5rem)' : '0.25rem',
                    transition: `left 900ms ${css}`,
                  }}
                />
              </div>
              <div>
                <b className="block text-[15px] font-medium">{easing.name}</b>
                <code className="text-xs text-subtle">{css}</code>
                <p className="mt-1 text-sm text-muted">{easing.use}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The sonic logo: a felt-piano D and A over a low D, 120 BPM, so the A lands half a beat after the D. */
export function SonicLogo() {
  const [message, setMessage] = useState('');
  function play() {
    const Context =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) {
      setMessage('This browser cannot play it.');
      return;
    }
    setMessage('');
    const context = new Context();
    const master = context.createGain();
    master.gain.value = 0.5;
    const soften = context.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = 2200;
    soften.Q.value = 0.4;
    master.connect(soften);
    soften.connect(context.destination);
    const note = (frequency: number, at: number, length: number, volume: number) => {
      for (const [multiple, share] of [
        [1, 1],
        [2, 0.22],
        [3, 0.06],
      ] as const) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency * multiple;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(volume * share, at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
        oscillator.connect(gain);
        gain.connect(master);
        oscillator.start(at);
        oscillator.stop(at + length + 0.05);
      }
    };
    const start = context.currentTime + 0.05;
    note(73.42, start, 3.2, 0.5);
    note(293.66, start, 2.2, 0.32);
    note(440, start + 0.25, 2.6, 0.3);
    setTimeout(() => void context.close(), 4200);
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={play}
        className="inline-flex h-8 items-center gap-2 rounded-full bg-surface-2 px-3.5 text-sm font-medium ring-1 ring-inset ring-line transition-colors hover:ring-line-strong"
      >
        Play the sonic logo
      </button>
      <span role="status" className="text-sm text-muted">
        {message}
      </span>
    </div>
  );
}
