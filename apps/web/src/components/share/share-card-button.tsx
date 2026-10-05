'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { DownloadIcon, LinkIcon, ShareIcon } from '@/components/ui/icons';
import { Modal } from '@/components/ui/modal';
import { cn } from '@/lib/cn';
import { SHARE_LOOK_LABEL, SHARE_LOOKS, type ShareLook } from '@/lib/share';

const SWATCH: Record<ShareLook, string> = {
  night: 'bg-[#0c0c0e]',
  paper: 'bg-[#f3efe6]',
  ember: 'bg-[#ff6a3d]',
};

const nothing = () => () => {};

/** Phones can hand a picture to the share sheet; most laptops cannot. */
function canShareFiles(): boolean {
  try {
    const probe = new File([new Blob()], 'card.png', { type: 'image/png' });
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/**
 * Share something as a 9:16 picture for Stories and Status. On a phone it opens the share sheet
 * with the picture attached; anywhere else it saves the picture or copies the link.
 */
export function ShareCardButton({
  cardPath,
  linkPath,
  fileName,
  title,
  alt,
  trigger = 'button',
  label = 'Share',
  className,
}: {
  /** Where the picture is drawn, without the look: `/share/profile/maya`. */
  cardPath: string;
  /** The page the link goes to, as a path: `/@maya`. */
  linkPath: string;
  /** The saved file's name, without `.png`. */
  fileName: string;
  /** The dialog's title. */
  title: string;
  /** What the picture shows, for people who cannot see it. */
  alt: string;
  /** A labelled button, a round icon button, or a quiet one for a row of small actions. */
  trigger?: 'button' | 'icon' | 'quiet';
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [look, setLook] = useState<ShareLook>('night');
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const files = useRef(new Map<ShareLook, File>());
  const nativeShare = useSyncExternalStore(nothing, canShareFiles, () => false);
  const src = `${cardPath}?look=${look}`;

  function show() {
    setLook('night');
    setStatus('loading');
    setNotice(null);
    setOpen(true);
  }

  function pick(next: ShareLook) {
    if (next === look) return;
    setLook(next);
    setStatus('loading');
    setNotice(null);
  }

  /** The picture as a file, kept so a second tap on Share or Save does not draw it again. */
  async function card(): Promise<File> {
    const cached = files.current.get(look);
    if (cached) return cached;
    const response = await fetch(src, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('card_failed');
    const file = new File([await response.blob()], `${fileName}.png`, { type: 'image/png' });
    files.current.set(look, file);
    return file;
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setNotice('That did not work. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  const share = () =>
    run(async () => {
      await navigator.share({ files: [await card()] });
    });

  const save = () =>
    run(async () => {
      const file = await card();
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('Saved to your downloads.');
    });

  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(`${window.location.origin}${linkPath}`);
      setNotice('Link copied.');
    });

  return (
    <>
      {trigger === 'icon' ? (
        <button
          type="button"
          onClick={show}
          aria-label={label}
          title={label}
          className={cn(
            'inline-flex size-10 items-center justify-center rounded-full bg-surface-2 text-fg ring-1 ring-inset ring-line transition-colors hover:ring-line-strong',
            className,
          )}
        >
          <ShareIcon className="size-[1.0625rem]" />
        </button>
      ) : trigger === 'quiet' ? (
        <button
          type="button"
          onClick={show}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm hover:bg-surface-2 hover:text-fg',
            className,
          )}
        >
          <ShareIcon className="size-4" />
          {label}
        </button>
      ) : (
        <Button variant="secondary" onClick={show} className={className}>
          <ShareIcon className="size-4" />
          {label}
        </Button>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="md"
        title={title}
        subtitle="Pick a look, then send it anywhere."
      >
        <div className="grid gap-6 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] sm:items-center">
          <div className="relative mx-auto aspect-[9/16] w-full max-w-52 overflow-hidden rounded-2xl bg-surface-2 ring-1 ring-inset ring-line sm:max-w-none">
            {/* eslint-disable-next-line @next/next/no-img-element -- drawn on demand by our own route */}
            <img
              key={src}
              src={src}
              alt={`${alt}, ${SHARE_LOOK_LABEL[look]} look`}
              onLoad={() => setStatus('ready')}
              onError={() => setStatus('failed')}
              className={cn(
                'size-full object-cover transition-opacity',
                status === 'ready' ? 'opacity-100' : 'opacity-0',
              )}
            />
            {status === 'loading' ? (
              <div aria-hidden className="absolute inset-0 animate-pulse bg-surface-2" />
            ) : null}
            {status === 'failed' ? (
              <p
                role="alert"
                className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-muted"
              >
                The card could not be made. Close this and try again.
              </p>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col gap-5">
            <div role="group" aria-label="Look" className="flex flex-wrap gap-2">
              {SHARE_LOOKS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={look === value}
                  onClick={() => pick(value)}
                  className={cn(
                    'inline-flex h-9 items-center gap-2 rounded-full pl-2 pr-3.5 text-sm font-medium transition-colors',
                    look === value
                      ? 'bg-fg text-bg'
                      : 'text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'size-[1.125rem] rounded-full ring-1 ring-inset ring-black/20',
                      SWATCH[value],
                    )}
                  />
                  {SHARE_LOOK_LABEL[value]}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2">
              {nativeShare ? (
                <Button onClick={() => void share()} disabled={busy || status !== 'ready'}>
                  <ShareIcon className="size-4" />
                  Share
                </Button>
              ) : null}
              <Button
                variant={nativeShare ? 'secondary' : 'primary'}
                onClick={() => void save()}
                disabled={busy || status !== 'ready'}
              >
                <DownloadIcon className="size-4" />
                Save image
              </Button>
              <Button variant="ghost" onClick={() => void copy()} disabled={busy}>
                <LinkIcon className="size-4" />
                Copy link
              </Button>
            </div>

            <p aria-live="polite" className="min-h-5 text-sm text-subtle">
              {notice ??
                (nativeShare
                  ? 'Opens your share sheet, with Stories and Status in it.'
                  : '1080 by 1920 pixels, PNG.')}
            </p>
          </div>
        </div>
      </Modal>
    </>
  );
}
