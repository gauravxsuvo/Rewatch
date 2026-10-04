'use client';

import { IMAGE_CONTENT_TYPES, IMAGE_MAX_BYTES, type ImagePurpose } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { apiClient, apiUpload } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/forms';
import { fileSrc } from '@/lib/media';

/** Avatar or banner picker: uploads immediately; the server validates and re-encodes. */
export function ImageUpload({
  purpose,
  current,
  fallback,
}: {
  purpose: ImagePurpose;
  /** Current image path on the API (`/v1/files/…`). */
  current: string | null;
  /** Initials shown when there is no avatar. */
  fallback: string;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const src = fileSrc(current);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : 'Upload failed. Try again.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    // Quick client-side checks for a friendlier message; the server decides.
    if (!(IMAGE_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      setError('Choose a JPEG, PNG or WebP image.');
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      setError('Images must be 5 MB or smaller.');
      return;
    }
    void run(() => apiUpload(`/me/${purpose}`, file));
  }

  const avatar = purpose === 'avatar';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <div
          className={cn(
            'relative overflow-hidden bg-surface-2 ring-1 ring-inset ring-line',
            avatar ? 'size-20 rounded-full' : 'aspect-[3/1] w-full max-w-sm rounded-xl',
          )}
        >
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element -- already-resized upload from our API
            <img src={src} alt="" className="size-full object-cover" />
          ) : (
            <span className="grid size-full place-items-center font-display text-2xl text-subtle">
              {avatar ? fallback : 'No banner'}
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? 'Working…' : src ? 'Replace' : 'Upload'}
          </Button>
          {src ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => run(() => apiClient(`/me/${purpose}`, { method: 'DELETE' }))}
            >
              Remove
            </Button>
          ) : null}
        </div>
        <input
          ref={input}
          type="file"
          accept={IMAGE_CONTENT_TYPES.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-label={`Choose ${purpose} image`}
          onChange={onChange}
        />
      </div>
      <p className="text-sm text-subtle">
        JPEG, PNG or WebP, up to 5 MB. {avatar ? 'Cropped to a square.' : 'Cropped to 3:1.'}{' '}
        Location and camera data are removed.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
