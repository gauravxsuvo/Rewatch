import { STATS_CATEGORIES, type Stats, type StatsCategory } from '@rewatch/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChoiceFilter, FilterRow } from '@/components/ui/choice-filter';
import { Stars } from '@/components/tracking/stars';
import { ButtonLink } from '@/components/ui/button';
import {
  CATEGORY_LABEL,
  formatAverage,
  formatHours,
  isEmptyStats,
  LIST_TITLES,
  periodLabel,
  plural,
  spokenDuration,
  statsHref,
} from '@/lib/stats';
import { BarChart, DecadesChart, RankedList, RatingsChart } from './charts';

const SEGMENT: Record<StatsCategory, string> = {
  film: 'bg-accent',
  series: 'bg-star',
  anime: 'bg-art-5',
  album: 'bg-art-3',
};

function Figure({ label, children, note }: { label: string; children: ReactNode; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wider text-subtle">{label}</dt>
      <dd className="mt-1.5">
        <span className="font-display text-4xl leading-none tabular-nums sm:text-5xl">
          {children}
        </span>
        {note ? <span className="mt-1.5 block text-sm text-muted">{note}</span> : null}
      </dd>
    </div>
  );
}

/** What was watched, how long it took and how it was rated; the split by kind when it is not filtered. */
function Overview({ stats }: { stats: Stats }) {
  const { overview, kind } = stats;
  const split = overview.byKind.filter((entry) => entry.works > 0);
  const total = split.reduce((sum, entry) => sum + entry.works, 0);
  const repeats = overview.viewings - overview.works;
  return (
    <section aria-label="Overview" className="rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
        <Figure
          label={kind ? CATEGORY_LABEL[kind] : 'Titles'}
          note={repeats > 0 ? `${plural(overview.viewings, 'viewing')} in all` : undefined}
        >
          {overview.works.toLocaleString('en')}
        </Figure>
        <Figure label="Time">
          <span aria-hidden>{formatHours(overview.minutes)}</span>
          <span className="sr-only">{spokenDuration(overview.minutes)}</span>
        </Figure>
        {overview.episodes > 0 ? (
          <Figure label="Episodes">{overview.episodes.toLocaleString('en')}</Figure>
        ) : null}
        {overview.tracks > 0 ? (
          <Figure label="Tracks">{overview.tracks.toLocaleString('en')}</Figure>
        ) : null}
        {overview.average !== null && overview.ratedCount ? (
          <Figure label="Average rating" note={plural(overview.ratedCount, 'rating')}>
            <span className="inline-flex items-baseline gap-3">
              {formatAverage(overview.average)}
              <Stars rating={Math.round(overview.average * 20)} className="text-base" />
            </span>
          </Figure>
        ) : null}
      </dl>

      {!kind && split.length > 1 ? (
        <div className="mt-6 border-t border-line pt-5">
          <div
            role="img"
            aria-label={`By kind: ${split.map((entry) => `${CATEGORY_LABEL[entry.kind]} ${entry.works}`).join(', ')}`}
            className="flex h-2 overflow-hidden rounded-full bg-surface-2"
          >
            {split.map((entry) => (
              <div
                key={entry.kind}
                className={SEGMENT[entry.kind]}
                style={{ width: `${(entry.works / total) * 100}%` }}
              />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
            {split.map((entry) => (
              <li key={entry.kind} className="flex items-center gap-2">
                <span aria-hidden className={`size-2 rounded-full ${SEGMENT[entry.kind]}`} />
                {CATEGORY_LABEL[entry.kind]}{' '}
                <span className="tabular-nums text-fg">{entry.works.toLocaleString('en')}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** Where things stand today: what is in progress, queued, liked. */
function Now({ now }: { now: NonNullable<Stats['now']> }) {
  const facts: Array<[string, number | null]> = [
    ['Watching', now.watching],
    ['On hold', now.paused],
    ['Dropped', now.dropped],
    ['In the backlog', now.backlog],
    ['Liked', now.liked],
  ];
  const shown = facts.filter(([, value]) => value !== null && value > 0);
  if (shown.length === 0) return null;
  return (
    <section aria-label="Right now" className="rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <h3 className="text-sm font-medium">Right now</h3>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3">
        {shown.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-subtle">{label}</dt>
            <dd className="font-display text-3xl tabular-nums">{value?.toLocaleString('en')}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Statistics for one person, from the precomputed rows the API serves. */
export function StatsView({ stats, self }: { stats: Stats; self: boolean }) {
  const { username, period, kind, rank, overview } = stats;
  const view = { period, kind: kind ?? undefined, rank };
  const empty = isEmptyStats(stats);
  // A year asked for by address stays among the chips even when it has nothing in it.
  const years =
    period === 'all' || stats.years.includes(period) ? stats.years : [period, ...stats.years];
  const lists = (
    ['genres', 'formats', 'directors', 'creators', 'actors', 'artists'] as const
  ).filter((list) => stats.top[list].length > 0);

  return (
    <div>
      <FilterRow clearHref={period !== 'all' || kind ? statsHref(username, {}) : undefined}>
        <ChoiceFilter
          label="Period"
          anyLabel={periodLabel('all')}
          choices={[
            {
              label: periodLabel('all'),
              href: statsHref(username, { ...view, period: 'all' }),
              active: period === 'all',
            },
            ...years.map((year) => ({
              label: year,
              href: statsHref(username, { ...view, period: year }),
              active: period === year,
            })),
          ]}
        />
        <ChoiceFilter
          label="Kind"
          choices={[
            {
              label: 'Everything',
              href: statsHref(username, { ...view, kind: undefined }),
              active: !kind,
            },
            ...STATS_CATEGORIES.map((category) => ({
              label: CATEGORY_LABEL[category],
              href: statsHref(username, { ...view, kind: category }),
              active: kind === category,
            })),
          ]}
        />
      </FilterRow>

      {empty ? (
        <p className="mt-10 rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
          {period !== 'all' || kind ? (
            <>
              Nothing here for{' '}
              {[kind ? CATEGORY_LABEL[kind].toLowerCase() : null, periodLabel(period).toLowerCase()]
                .filter(Boolean)
                .join(' in ')}
              .{' '}
              <Link
                href={statsHref(username, {})}
                className="font-medium text-fg underline underline-offset-4"
              >
                See everything
              </Link>
            </>
          ) : self ? (
            <>
              <span className="block">
                Nothing to count yet. Mark something watched or listened to, rate it, or log it in
                your diary, and your numbers appear here.
              </span>
              <span className="mt-5 flex justify-center">
                <ButtonLink href="/explore">Find something</ButtonLink>
              </span>
            </>
          ) : (
            `@${username} has not watched or listened to anything yet.`
          )}
        </p>
      ) : (
        <div className="mt-8 space-y-6">
          <Overview stats={stats} />

          <div className="grid gap-6 md:grid-cols-2">
            <BarChart
              title={stats.trend.unit === 'month' ? 'Viewings by month' : 'Viewings by year'}
              total={plural(overview.viewings + overview.episodes + overview.tracks, 'viewing')}
              points={stats.trend.points}
              pick={(point) => point.titles + point.parts}
              describe={(value) => plural(value, 'viewing')}
            />
            <BarChart
              title={stats.trend.unit === 'month' ? 'Time by month' : 'Time by year'}
              total={formatHours(overview.minutes)}
              points={stats.trend.points}
              pick={(point) => point.minutes}
              describe={spokenDuration}
            />
          </div>

          {stats.ratings ? (
            <div className="grid gap-6 md:grid-cols-2">
              <RatingsChart {...stats.ratings} />
              {stats.top.decades.length > 0 ? <DecadesChart decades={stats.top.decades} /> : null}
            </div>
          ) : stats.top.decades.length > 0 ? (
            <DecadesChart decades={stats.top.decades} />
          ) : null}

          {lists.length > 0 ? (
            <div>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-2xl">Breakdown</h2>
                {stats.ratings ? (
                  <FilterRow>
                    <ChoiceFilter
                      label="Order"
                      anyLabel="Most watched"
                      choices={[
                        {
                          label: 'Most watched',
                          href: statsHref(username, { ...view, rank: 'watched' }),
                          active: rank === 'watched',
                        },
                        {
                          label: 'Highest rated',
                          href: statsHref(username, { ...view, rank: 'rating' }),
                          active: rank === 'rating',
                        },
                      ]}
                    />
                  </FilterRow>
                ) : null}
              </div>
              {rank === 'rating' ? (
                <p className="mb-4 text-sm text-muted">
                  Only what has at least three rated works is ranked by rating.
                </p>
              ) : null}
              <div className="grid gap-6 md:grid-cols-2">
                {lists.map((list) => (
                  <RankedList key={list} list={list} entries={stats.top[list]} />
                ))}
              </div>
            </div>
          ) : rank === 'rating' ? (
            <p className="rounded-2xl px-6 py-10 text-center text-sm text-muted ring-1 ring-inset ring-line">
              Nothing has three rated works yet, so there is no {LIST_TITLES.genres.toLowerCase()}{' '}
              or people list ranked by rating.{' '}
              <Link
                href={statsHref(username, { ...view, rank: 'watched' })}
                className="font-medium text-fg underline underline-offset-4"
              >
                Most watched
              </Link>
            </p>
          ) : null}

          {stats.now ? <Now now={stats.now} /> : null}

          <p className="text-xs leading-relaxed text-subtle">
            A viewing is a diary entry on its date, an episode or a track; something marked watched
            or rated without an entry counts on the day it was marked. Anime means films and series
            tagged anime, kept apart from films and series so the numbers add up. Time adds film
            runtimes, episode runtimes and album lengths; what has no runtime counts as zero.
          </p>
        </div>
      )}
    </div>
  );
}
