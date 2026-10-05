'use client';

import { IMAGE_CONTENT_TYPES, type ImagePurpose } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { apiClient, apiUpload } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import { CROP_TARGETS, megabytes, PICK_MAX_BYTES } from '@/lib/crop';
import { describeError } from '@/lib/forms';
import { fileSrc } from '@/lib/media';
import { ImageCropper } from './image-cropper';

/**
 * Avatar or banner picker. A chosen photo opens a crop step first, and what is saved is the
 * cropped picture, already small enough for the limit; the server checks and re-encodes it.
 */
export function ImageUpload({
  purpose,
  current,
  fallback,
}: {
  purpose: ImagePurpose;
  /** Current image: a path on the API (`/v1/files/…`) or its full address on the CDN. */
  current: string | null;
  /** Initials shown when there is no avatar. */
  fallback: string;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** An object URL of the photo being cropped. */
  const [cropping, setCropping] = useState<string | null>(null);
  const src = fileSrc(current);
  const avatar = purpose === 'avatar';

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
    }
  }

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Let the same file be chosen again after a cancel.
    event.target.value = '';
    if (!file) return;
    // Quick client-side checks for a friendlier message; the server decides.
    if (!(IMAGE_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      setError('Choose a JPEG, PNG or WebP image.');
      return;
    }
    if (file.size > PICK_MAX_BYTES) {
      setError(`Choose a photo under ${megabytes(PICK_MAX_BYTES)}.`);
      return;
    }
    setError(null);
    setCropping(URL.createObjectURL(file));
  }

  function closeCropper() {
    if (cropping) URL.revokeObjectURL(cropping);
    setCropping(null);
  }

  function save(image: Blob) {
    closeCropper();
    void run(() => apiUpload(`/me/${purpose}`, image));
  }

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
        JPEG, PNG or WebP. You crop it before it uploads, and it is saved under{' '}
        {megabytes(CROP_TARGETS[purpose].maxBytes)}. Location and camera data are removed.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      <Modal
        open={cropping !== null}
        onClose={closeCropper}
        size="sm"
        title={avatar ? 'Crop your profile picture' : 'Crop your banner'}
        subtitle={
          avatar ? 'Drag to move. Zoom to fit.' : 'The frame is the wide 3:1 shape your banner has.'
        }
      >
        {cropping ? (
          <ImageCropper purpose={purpose} src={cropping} onCancel={closeCropper} onSave={save} />
        ) : null}
      </Modal>
    </div>
  );
}
