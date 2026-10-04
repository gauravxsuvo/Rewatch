import type { MediaStats } from '@rewatch/contracts';
import { apiServer } from '@/lib/api/server';
import { histogramHeights } from '@/lib/tracking';
import { Stars } from './stars';
import { StarGlyph } from '@/components/ui/icons';

const count = (value: number) => value.toLocaleString('en');

/** Everyone's ratings of a work, and how many people watched, liked or queued it. */
export async function StatsSummary({
  mediaId,
  verb,
}: {
  mediaId: string;
  verb: 'watch' | 'listen';
}) {
  const stats = await apiServer<MediaStats>(`/media/${mediaId}/stats`);
  const heights = histogramHeights(stats.histogram);
  const facts: Array<[number, string]> = [
    [stats.completedCount, verb === 'listen' ? 'listened' : 'watched'],
    [stats.inProgressCount, verb === 'listen' ? 'listening' : 'watching'],
    [stats.likeCount, stats.likeCount === 1 ? 'like' : 'likes'],
    [stats.reviewCount, stats.reviewCount === 1 ? 'review' : 'reviews'],
    [stats.backlogCount, 'in backlogs'],
  ];
  const active = facts.filter(([value]) => value > 0);

  return (
    <section aria-label="Ratings" className="rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <div className="flex items-end justify-between gap-6">
        <div className="shrink-0">
          <p className="text-xs font-medium uppercase tracking-wider text-subtle">Rating</p>
          {stats.ratingAverage !== null ? (
            <>
              <p className="mt-1.5 font-display text-5xl leading-none tabular-nums">
                {stats.ratingAverage.toFixed(1)}
              </p>
              <Stars rating={Math.round(stats.ratingAverage * 20)} className="mt-2 text-lg" />
              <p className="mt-1.5 text-sm text-muted">
                {count(stats.ratingCount)} {stats.ratingCount === 1 ? 'rating' : 'ratings'}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">No ratings yet</p>
          )}
        </div>
        {stats.ratingCount > 0 ? (
          <div className="min-w-0 flex-1">
            <div
              role="img"
              aria-label={`Rating distribution from half a star to five stars: ${stats.histogram.join(', ')}`}
              className="flex h-16 items-end gap-1"
            >
              {heights.map((height, index) => (
                <div
                  key={index}
                  className="flex-1 rounded-t-sm bg-star/70"
                  style={{
                    height: `${Math.max(height, 4)}%`,
                    opacity: stats.histogram[index] ? 1 : 0.25,
                  }}
                />
              ))}
            </div>
            <div aria-hidden className="mt-1.5 flex justify-between text-xs text-subtle">
              <span>½</span>
              <span className="flex gap-px">
                {[1, 2, 3, 4, 5].map((n) => (
                  <StarGlyph key={n} className="size-3" />
                ))}
              </span>
            </div>
          </div>
        ) : null}
      </div>
      {active.length > 0 ? (
        <dl className="mt-5 flex flex-wrap gap-x-6 gap-y-2 border-t border-line pt-4 text-sm">
          {active.map(([value, label]) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt className="sr-only">{label}</dt>
              <dd>
                <span className="font-medium tabular-nums">{count(value)}</span>{' '}
                <span className="text-muted">{label}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : stats.ratingCount === 0 ? (
        <p className="mt-4 border-t border-line pt-4 text-sm text-subtle">
          Nobody has logged this yet. Be the first.
        </p>
      ) : null}
    </section>
  );
}
