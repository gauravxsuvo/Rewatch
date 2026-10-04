import type { StatsEntry, StatsPoint } from '@rewatch/contracts';
import Link from 'next/link';
import { Stars } from '@/components/tracking/stars';
import { cn } from '@/lib/cn';
import {
  barPercents,
  chartSummary,
  decadeLabel,
  entryHref,
  formatAverage,
  labelEvery,
  LIST_TITLES,
  pointLabel,
  pointName,
} from '@/lib/stats';
import { histogramHeights } from '@/lib/tracking';
import { StarGlyph } from '@/components/ui/icons';

/** Columns over time (months of a year, or the years of all time). */
export function BarChart({
  title,
  total,
  points,
  pick,
  describe,
}: {
  title: string;
  /** The figure for the whole period, shown beside the title. */
  total: string;
  points: readonly StatsPoint[];
  pick: (point: StatsPoint) => number;
  /** One value in words ("3 viewings"). */
  describe: (value: number) => string;
}) {
  const heights = barPercents(points.map(pick));
  const every = labelEvery(points.length);
  return (
    <figure className="min-w-0 rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <figcaption className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-medium">{title}</h3>
        <span className="text-sm tabular-nums text-muted">{total}</span>
      </figcaption>
      <div
        role="img"
        aria-label={`${title}. ${chartSummary(points, pick, describe)}`}
        className="mt-4 flex h-32 items-end gap-1"
      >
        {points.map((point, index) => (
          <div key={point.at} className="flex h-full min-w-0 flex-1 flex-col justify-end">
            <div
              title={`${pointName(point.at)}: ${describe(pick(point))}`}
              className={cn('rounded-t-sm', pick(point) > 0 ? 'bg-accent/80' : 'bg-line')}
              style={{ height: pick(point) > 0 ? `${heights[index]}%` : '2px' }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden className="mt-1.5 flex gap-1 text-[11px] text-subtle">
        {points.map((point, index) => (
          <span key={point.at} className="min-w-0 flex-1 text-center">
            {index % every === 0 ? pointLabel(point.at) : ''}
          </span>
        ))}
      </div>
    </figure>
  );
}

/** How the ratings spread from half a star to five, with the average. */
export function RatingsChart({
  count,
  average,
  histogram,
}: {
  count: number;
  average: number | null;
  histogram: readonly number[];
}) {
  const heights = histogramHeights([...histogram]);
  return (
    <section aria-label="Ratings" className="rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <h3 className="text-sm font-medium">Ratings</h3>
      {average === null || count === 0 ? (
        <p className="mt-3 text-sm text-muted">No ratings in this view.</p>
      ) : (
        <div className="mt-4 flex items-end justify-between gap-6">
          <div className="shrink-0">
            <p className="font-display text-5xl leading-none tabular-nums">
              {formatAverage(average)}
            </p>
            <Stars rating={Math.round(average * 20)} className="mt-2 text-lg" />
            <p className="mt-1.5 text-sm text-muted">
              {count.toLocaleString('en')} {count === 1 ? 'rating' : 'ratings'}
            </p>
          </div>
          <div className="min-w-0 flex-1">
            <div
              role="img"
              aria-label={`Rating distribution from half a star to five stars: ${histogram.join(', ')}`}
              className="flex h-24 items-end gap-1"
            >
              {heights.map((height, index) => (
                <div
                  key={index}
                  title={`${histogram[index]} ${histogram[index] === 1 ? 'work' : 'works'}`}
                  className="flex-1 rounded-t-sm bg-star/70"
                  style={{
                    height: `${Math.max(height, 4)}%`,
                    opacity: histogram[index] ? 1 : 0.25,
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
        </div>
      )}
    </section>
  );
}

/** The decades of what was watched, oldest first. */
export function DecadesChart({ decades }: { decades: readonly StatsEntry[] }) {
  const heights = barPercents(decades.map((entry) => entry.works));
  const summary = decades.map((entry) => `${entry.label}: ${entry.works}`).join(', ');
  return (
    <section aria-label="Decades" className="rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <h3 className="text-sm font-medium">Decades</h3>
      <div
        role="img"
        aria-label={`Works by decade. ${summary}`}
        className="mt-4 flex h-28 items-end gap-1.5"
      >
        {decades.map((entry, index) => (
          <div key={entry.key} className="flex h-full min-w-0 flex-1 flex-col justify-end">
            <div
              title={`${entry.label}: ${entry.works}`}
              className="rounded-t-sm bg-accent/80"
              style={{ height: `${heights[index]}%` }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden className="mt-1.5 flex gap-1.5 text-[11px] text-subtle">
        {decades.map((entry, index) => (
          <span key={entry.key} className="min-w-0 flex-1 text-center">
            {index % labelEvery(decades.length, 10) === 0 ? decadeLabel(entry.label) : ''}
          </span>
        ))}
      </div>
    </section>
  );
}

/** A ranked list with a bar behind each row, as long as its share of the first. */
export function RankedList({
  list,
  entries,
}: {
  list: keyof typeof LIST_TITLES;
  entries: readonly StatsEntry[];
}) {
  const widths = barPercents(
    entries.map((entry) => entry.works),
    6,
  );
  return (
    <section
      aria-label={LIST_TITLES[list]}
      className="min-w-0 rounded-2xl p-5 ring-1 ring-line sm:p-6"
    >
      <h3 className="text-sm font-medium">{LIST_TITLES[list]}</h3>
      <ol className="mt-3 space-y-1">
        {entries.map((entry, index) => {
          const href = entryHref(list, entry);
          return (
            <li
              key={entry.key}
              className="relative flex items-center gap-3 overflow-hidden rounded-lg px-3 py-2"
            >
              <span
                aria-hidden
                className="absolute inset-y-0 left-0 rounded-lg bg-accent/10"
                style={{ width: `${widths[index]}%` }}
              />
              <span className="relative w-5 shrink-0 text-right text-xs tabular-nums text-subtle">
                {index + 1}
              </span>
              <span className="relative min-w-0 flex-1 truncate text-sm">
                {href ? (
                  <Link href={href} className="hover:underline">
                    {entry.label}
                  </Link>
                ) : (
                  entry.label
                )}
              </span>
              {entry.average !== null ? (
                <span
                  className="relative shrink-0 text-xs tabular-nums text-muted"
                  title={`Average rating, ${entry.ratedCount} rated`}
                >
                  <StarGlyph className="inline-block size-3.5 align-[-0.1em] text-star" />{' '}
                  {formatAverage(entry.average)}
                  <span className="sr-only"> stars on average</span>
                </span>
              ) : null}
              <span className="relative w-8 shrink-0 text-right text-sm font-medium tabular-nums">
                {entry.works}
                <span className="sr-only"> {entry.works === 1 ? 'work' : 'works'}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
