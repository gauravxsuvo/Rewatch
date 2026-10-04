import {
  STATS_CATEGORIES,
  STATS_LISTS,
  STATS_MIN_RATED,
  type Stats,
  type StatsCategory,
  type StatsEntry,
  type StatsPoint,
  type StatsQuery,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import type { Viewer } from '../auth/types';
import type { PeopleService } from '../people/service';
import type { SocialService } from '../social/service';
import { trackingRepository } from '../tracking/repository';
import { combine, contributionOf, isEmptyContribution } from './contribution';
import {
  statisticsRepository as repo,
  type MonthRow,
  type TopOrder,
  type TopRow,
  type TotalRow,
} from './repository';
import { rebuild } from './tracker';

export interface StatisticsServiceDeps {
  db: Database;
  social: SocialService;
  people: PeopleService;
}

/** How many people the nightly job re-checks (people with no baseline first). */
export const RECONCILE_USERS_PER_RUN = 500;
const RECONCILE_BUDGET_MS = 10 * 60_000;

/** Stars out of five, to two decimals (ratings are stored 10–100). */
const stars = (sum: number, count: number) =>
  count > 0 ? Math.round((sum / count / 20) * 100) / 100 : null;

const sum = <T>(rows: readonly T[], pick: (row: T) => number) =>
  rows.reduce((total, row) => total + pick(row), 0);

/** The twelve months of a year, or every year from the first to the last with something. */
function trendOf(period: string, rows: readonly MonthRow[]): Stats['trend'] {
  const points = new Map<string, StatsPoint>();
  const add = (at: string, row: MonthRow) => {
    const point = points.get(at) ?? { at, titles: 0, parts: 0, minutes: 0 };
    point.titles += row.titles;
    point.parts += row.parts;
    point.minutes += row.minutes;
    points.set(at, point);
  };
  if (period !== 'all') {
    for (let month = 1; month <= 12; month += 1) {
      const at = `${period}-${String(month).padStart(2, '0')}`;
      points.set(at, { at, titles: 0, parts: 0, minutes: 0 });
    }
    for (const row of rows) add(row.month.slice(0, 7), row);
    return { unit: 'month', points: [...points.values()] };
  }
  for (const row of rows) add(row.month.slice(0, 4), row);
  const years = [...points.keys()].map(Number);
  if (years.length > 0) {
    for (let year = Math.min(...years); year <= Math.max(...years); year += 1) {
      const at = String(year);
      if (!points.has(at)) points.set(at, { at, titles: 0, parts: 0, minutes: 0 });
    }
  }
  return { unit: 'year', points: [...points.values()].sort((a, b) => a.at.localeCompare(b.at)) };
}

export function createStatisticsService({ db, social, people }: StatisticsServiceDeps) {
  /** Rebuilds a person's rows from their tracking rows, under their tracking lock. */
  async function recompute(userId: string): Promise<{ hadBaseline: boolean; wrong: number }> {
    return db.transaction(async (tx) => {
      await trackingRepository.lockUser(tx, userId);
      const hadBaseline = await repo.hasBaseline(tx, userId);
      return { hadBaseline, wrong: await rebuild(tx, userId) };
    });
  }

  /** Makes sure the rows are a valid baseline (first read of a person who has none yet). */
  async function ensureBaseline(userId: string): Promise<void> {
    if (await repo.hasBaseline(db, userId)) return;
    await db.transaction(async (tx) => {
      await trackingRepository.lockUser(tx, userId);
      if (!(await repo.hasBaseline(tx, userId))) await rebuild(tx, userId);
    });
  }

  async function entries(
    rows: readonly TopRow[],
    showRatings: boolean,
  ): Promise<Map<string, StatsEntry[]>> {
    const genreIds = rows
      .filter((row) => row.feature_type === 'genre' || row.feature_type === 'format')
      .map((row) => Number(row.feature_id));
    const personIds = rows
      .filter((row) => ['director', 'creator', 'actor', 'artist'].includes(row.feature_type))
      .map((row) => row.feature_id);
    const [genres, persons] = await Promise.all([
      repo.genres(db, genreIds),
      people.summariesByIds([...new Set(personIds)]),
    ]);
    const grouped = new Map<string, StatsEntry[]>();
    for (const row of rows) {
      let entry: Pick<StatsEntry, 'label' | 'slug' | 'domain' | 'imageUrl'> | undefined;
      if (row.feature_type === 'genre' || row.feature_type === 'format') {
        const genre = genres.get(Number(row.feature_id));
        if (genre) entry = { label: genre.name, slug: genre.slug, domain: null, imageUrl: null };
      } else if (row.feature_type === 'decade') {
        entry = { label: `${row.feature_id}s`, slug: null, domain: null, imageUrl: null };
      } else {
        const person = persons.get(row.feature_id);
        if (person) {
          entry = {
            label: person.name,
            slug: person.slug,
            domain: person.domain,
            imageUrl: person.imageUrl,
          };
        }
      }
      if (!entry) continue;
      const list = grouped.get(row.feature_type) ?? [];
      list.push({
        key: row.feature_id,
        ...entry,
        works: row.works,
        ratedCount: showRatings ? row.rated_count : null,
        average: showRatings ? stars(row.rating_sum, row.rated_count) : null,
      });
      grouped.set(row.feature_type, list);
    }
    return grouped;
  }

  function overviewOf(
    totals: readonly TotalRow[],
    months: readonly MonthRow[],
    category: StatsCategory | undefined,
    showRatings: boolean,
  ): Stats['overview'] {
    const wanted = <T extends { category: StatsCategory }>(rows: readonly T[]) =>
      category ? rows.filter((row) => row.category === category) : rows;
    const inTotals = wanted(totals);
    const inMonths = wanted(months);
    const partsOf = (kinds: readonly StatsCategory[]) =>
      sum(
        inMonths.filter((row) => kinds.includes(row.category)),
        (row) => row.parts,
      );
    const ratedCount = sum(inTotals, (row) => row.rated_count);
    return {
      works: sum(inTotals, (row) => row.works),
      viewings: sum(inMonths, (row) => row.titles),
      rewatches: sum(inMonths, (row) => row.rewatches),
      episodes: partsOf(['series', 'anime']),
      tracks: partsOf(['album']),
      minutes: sum(inMonths, (row) => row.minutes),
      ratedCount: showRatings ? ratedCount : null,
      average: showRatings
        ? stars(
            sum(inTotals, (row) => row.rating_sum),
            ratedCount,
          )
        : null,
      byKind: STATS_CATEGORIES.map((kind) => ({
        kind,
        works: sum(
          totals.filter((row) => row.category === kind),
          (row) => row.works,
        ),
        minutes: sum(
          months.filter((row) => row.category === kind),
          (row) => row.minutes,
        ),
      })),
    };
  }

  return {
    recompute,
    ensureBaseline,

    /**
     * A person's statistics as the viewer may see them. They follow the diary
     * setting (no access: 404), the rating figures the ratings setting, the
     * backlog size the backlog setting (ADR-049).
     */
    async get(viewer: Viewer | null, username: string, query: StatsQuery): Promise<Stats> {
      const { owner, view } = await social.sectionOwner(viewer?.userId ?? null, username, 'diary');
      await ensureBaseline(owner.id);
      const { period, kind: category } = query;
      const showRatings = view.ratings;
      const order: TopOrder = !showRatings
        ? 'count_blind'
        : query.rank === 'rating'
          ? 'rating'
          : 'count';

      const [years, totals, months, histogram, decades, top, counters] = await Promise.all([
        repo.years(db, owner.id),
        repo.totals(db, owner.id, period),
        repo.months(db, owner.id, period),
        showRatings ? repo.histogram(db, owner.id, period, category) : Promise.resolve([]),
        repo.decades(db, owner.id, period, category),
        repo.top(db, owner.id, period, {
          types: STATS_LISTS,
          category,
          order,
          minRated: STATS_MIN_RATED,
          limit: query.limit,
        }),
        period === 'all' ? repo.counters(db, owner.id) : Promise.resolve(null),
      ]);

      const named = await entries([...top, ...decades], showRatings);
      const list = (type: string) => named.get(type) ?? [];

      const buckets = new Array<number>(10).fill(0);
      for (const row of histogram) {
        if (row.bucket >= 1 && row.bucket <= 10) buckets[row.bucket - 1] = row.works;
      }
      const inTotals = category ? totals.filter((row) => row.category === category) : totals;
      const ratedCount = sum(inTotals, (row) => row.rated_count);

      return {
        username: owner.username,
        period,
        kind: category ?? null,
        rank: showRatings ? query.rank : 'watched',
        years,
        overview: overviewOf(totals, months, category, showRatings),
        trend: trendOf(
          period,
          category ? months.filter((row) => row.category === category) : months,
        ),
        ratings: showRatings
          ? {
              count: ratedCount,
              average: stars(
                sum(inTotals, (row) => row.rating_sum),
                ratedCount,
              ),
              histogram: buckets,
            }
          : null,
        now: counters
          ? {
              watching: counters.watching,
              paused: counters.paused,
              dropped: counters.dropped,
              backlog: view.backlog ? counters.backlog : null,
              liked: showRatings ? counters.liked : null,
            }
          : null,
        top: {
          genres: list('genre'),
          formats: list('format'),
          directors: list('director'),
          creators: list('creator'),
          actors: list('actor'),
          artists: list('artist'),
          decades: list('decade'),
        },
      };
    },

    /**
     * How many stored rows differ from a fresh recompute (0 = exact). Reads only;
     * used by tests and by operators asking "is this person's page right?".
     */
    async verify(userId: string): Promise<number> {
      const fresh = await contributionOf(db, userId);
      const stored = await repo.stored(db, userId);
      const delta = combine(fresh, stored, -1);
      return isEmptyContribution(delta) ? 0 : delta.features.size + delta.periods.size + 1;
    },

    /**
     * Nightly: rebuilds the people with no baseline, then those checked longest ago,
     * up to `limit` in all and within a time budget. Returns how many were rebuilt
     * from nothing, and how many already-valid ones had rows that were wrong.
     */
    async reconcile(
      options: { limit?: number; budgetMs?: number } = {},
    ): Promise<{ checked: number; built: number; drifted: number }> {
      const deadline = Date.now() + (options.budgetMs ?? RECONCILE_BUDGET_MS);
      const due = await repo.dueForCheck(db, options.limit ?? RECONCILE_USERS_PER_RUN);
      let built = 0;
      let drifted = 0;
      let checked = 0;
      for (const userId of due) {
        if (Date.now() > deadline) break;
        const result = await recompute(userId);
        checked += 1;
        if (!result.hadBaseline) built += 1;
        else if (result.wrong > 0) drifted += 1;
      }
      return { checked, built, drifted };
    },

    /**
     * After works were merged (inside the merge's transaction): everyone who tracks
     * them must have their statistics rebuilt, since rows moved between works.
     */
    async invalidateForWorks(mediaIds: readonly string[], tx: DbExecutor): Promise<number> {
      const userIds = await repo.trackersOf(tx, mediaIds);
      await repo.clearBaseline(tx, userIds);
      return userIds.length;
    },
  };
}

export type StatisticsService = ReturnType<typeof createStatisticsService>;
