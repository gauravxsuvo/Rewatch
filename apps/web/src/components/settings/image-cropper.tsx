'use client';

import type { ImagePurpose } from '@rewatch/contracts';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Button } from '@/components/ui/button';
import { ZoomInIcon, ZoomOutIcon } from '@/components/ui/icons';
import {
  clampView,
  CROP_TARGETS,
  MAX_ZOOM,
  megabytes,
  zoomTo,
  type CropView,
  type Size,
} from '@/lib/crop';
import { exportCrop } from '@/lib/crop-export';

const MIN_SIDE = 64;
const NUDGE = 12;

/** Where the crop window sits in the stage, for each kind of picture. */
function windowSize(purpose: ImagePurpose, stage: Size): Size {
  if (purpose === 'avatar') {
    const side = Math.round(stage.height * 0.76);
    return { width: side, height: side };
  }
  const width = Math.max(120, stage.width - 32);
  return { width, height: Math.round(width / 3) };
}

/**
 * Drag the photo, zoom with the slider, the wheel or two fingers, and save what is inside the
 * frame. Arrow keys and plus and minus do the same from the keyboard.
 */
export function ImageCropper({
  purpose,
  src,
  onCancel,
  onSave,
}: {
  purpose: ImagePurpose;
  /** An object URL of the chosen file. */
  src: string;
  onCancel: () => void;
  onSave: (image: Blob) => void;
}) {
  const target = CROP_TARGETS[purpose];
  const round = purpose === 'avatar';
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [stage, setStage] = useState<Size | null>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [view, setView] = useState<CropView>({ zoom: 1, x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const frame = stage ? windowSize(purpose, stage) : null;
  const ready = natural !== null && frame !== null;
  const shown = ready ? clampView(view, natural, frame) : view;
  const tooSmall = natural !== null && Math.min(natural.width, natural.height) < MIN_SIDE;

  // Handlers read the current geometry from here, so the wheel listener never goes stale.
  const geometry = useRef<{ image: Size; window: Size } | null>(null);
  useEffect(() => {
    geometry.current = ready ? { image: natural, window: frame } : null;
  });

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setStage({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function change(next: (current: CropView, image: Size, window: Size) => CropView) {
    const now = geometry.current;
    if (!now) return;
    setView((current) => next(clampView(current, now.image, now.window), now.image, now.window));
  }

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      change((current, image, window) =>
        zoomTo(current, current.zoom * Math.exp(-event.deltaY * 0.002), image, window),
      );
    }
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pinch.current =
      pointers.current.size === 2 ? { distance: distance(), zoom: shown.zoom } : pinch.current;
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) {
      const dx = event.clientX - before.x;
      const dy = event.clientY - before.y;
      change((current, image, window) =>
        clampView({ ...current, x: current.x + dx, y: current.y + dy }, image, window),
      );
    } else if (pinch.current && pinch.current.distance > 0) {
      const { distance: start, zoom } = pinch.current;
      const ratio = distance() / start;
      change((current, image, window) => zoomTo(current, zoom * ratio, image, window));
    }
  }

  function onPointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    pinch.current = null;
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-NUDGE, 0],
      ArrowRight: [NUDGE, 0],
      ArrowUp: [0, -NUDGE],
      ArrowDown: [0, NUDGE],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      change((current, image, window) =>
        clampView({ ...current, x: current.x + move[0], y: current.y + move[1] }, image, window),
      );
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault();
      const factor = event.key === '-' ? 1 / 1.15 : 1.15;
      change((current, image, window) => zoomTo(current, current.zoom * factor, image, window));
    }
  }

  async function save() {
    const img = imageRef.current;
    if (!img || !ready) return;
    setBusy(true);
    setError(null);
    try {
      onSave(await exportCrop(img, shown, frame, target));
    } catch {
      setError('That photo could not be saved small enough. Zoom in a little or pick another one.');
      setBusy(false);
    }
  }

  const scale = ready ? Math.max(frame.width / natural.width, frame.height / natural.height) : 1;
  const zoomed = scale * shown.zoom;

  return (
    <div className="flex flex-col gap-4">
      <div
        ref={stageRef}
        role="group"
        tabIndex={0}
        aria-label={`Crop area for your ${round ? 'profile picture' : 'banner'}. Drag the photo to move it. Use the arrow keys to move, and plus and minus to zoom.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
        className={`relative touch-none select-none overflow-hidden rounded-xl bg-black outline-offset-2 ${
          round ? 'aspect-[4/3]' : 'aspect-video'
        } ${ready ? 'cursor-grab active:cursor-grabbing' : ''}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the chosen file */}
        <img
          ref={imageRef}
          src={src}
          alt=""
          draggable={false}
          onLoad={(event) =>
            setNatural({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }
          onError={() => setError('That file could not be opened as an image.')}
          className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
          style={
            ready
              ? {
                  width: natural.width * zoomed,
                  height: natural.height * zoomed,
                  transform: `translate(-50%, -50%) translate(${shown.x}px, ${shown.y}px)`,
                }
              : { visibility: 'hidden' }
          }
        />
        {frame ? (
          <div
            aria-hidden
            className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 shadow-[0_0_0_999px_rgba(8,8,10,0.62)] ring-1 ring-inset ring-white/90 ${
              round ? 'rounded-full' : 'rounded-lg'
            }`}
            style={{ width: frame.width, height: frame.height }}
          >
            {round ? null : (
              <>
                <span className="absolute inset-y-0 left-1/3 border-l border-white/30" />
                <span className="absolute inset-y-0 left-2/3 border-l border-white/30" />
              </>
            )}
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-3 text-muted">
        <ZoomOutIcon className="size-5" />
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={shown.zoom}
          disabled={!ready}
          aria-label="Zoom"
          onChange={(event) => {
            const zoom = Number(event.target.value);
            change((current, image, window) => zoomTo(current, zoom, image, window));
          }}
          className="h-5 min-w-0 flex-1 accent-accent"
        />
        <ZoomInIcon className="size-5" />
      </div>

      {tooSmall ? (
        <p role="alert" className="text-sm text-danger">
          That image is too small. Pick one at least {MIN_SIDE} pixels wide and tall.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[30ch] text-sm text-subtle">
          {round ? 'Saved square' : 'Saved at 3:1'}, under {megabytes(target.maxBytes)}.
        </p>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={!ready || tooSmall || busy}>
            {busy ? 'Saving…' : round ? 'Save photo' : 'Save banner'}
          </Button>
        </div>
      </div>
    </div>
  );
}
