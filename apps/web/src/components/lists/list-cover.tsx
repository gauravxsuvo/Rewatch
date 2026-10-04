import type { MediaSummary } from '@rewatch/contracts';
import { Artwork } from '@/components/media/artwork';
import { cn } from '@/lib/cn';

/**
 * A list's cover: its first works fanned out left to right, the cover on top.
 * Every tile is poster-shaped, so albums and posters mix evenly.
 */
export function ListCover({ preview, className }: { preview: MediaSummary[]; className?: string }) {
  const frame = cn('relative aspect-[3/2] w-full overflow-hidden rounded-xl', className);
  if (preview.length === 0) {
    return (
      <div
        aria-hidden
        className={cn(frame, 'grid place-items-center bg-surface-2 ring-1 ring-inset ring-line')}
      >
        <span className="text-sm text-subtle">Empty list</span>
      </div>
    );
  }
  // A tile is about 44% of the frame wide; the rest of the width is shared as the step.
  const step = preview.length > 1 ? 56 / (preview.length - 1) : 0;
  return (
    <div aria-hidden className={cn(frame, 'bg-surface-2 ring-1 ring-inset ring-line')}>
      {preview.map((work, index) => (
        <div
          key={work.id}
          className="absolute inset-y-0 w-[44%] p-[3%] pr-0"
          style={{
            left: `${preview.length > 1 ? index * step : 28}%`,
            zIndex: preview.length - index,
          }}
        >
          <Artwork
            seed={work.id}
            kind={work.kind}
            title={work.title}
            src={work.posterUrl}
            caption={work.releaseYear ? String(work.releaseYear) : null}
            sizes="160px"
            className="h-full w-full aspect-auto! shadow-lg"
          />
        </div>
      ))}
    </div>
  );
}
