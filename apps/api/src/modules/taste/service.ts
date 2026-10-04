import {
  TASTE_COMPONENTS,
  TASTE_MIN_TITLES,
  type StatsCategory,
  type TasteMatch,
  type TastePeople,
  type TasteProfile,
  type TasteSharedTitle,
  type TasteTrait,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { badRequest, notFound } from '../../lib/errors';
import type { Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import type { PeopleService } from '../people/service';
import type { SocialService } from '../social/service';
import type { StatisticsService } from '../statistics/service';
import { trackingRepository } from '../tracking/repository';
import {
  COMPONENT_WEIGHTS,
  buildTraits,
  compareTraits,
  idf,
  meanRating,
  relativeStrengths,
  scoreMatch,
  strengthOf,
  type MatchEvidence,
  type MatchScore,
  type Trait,
} from './algorithm';
import { CANDIDATE_LIMIT, tasteRepository as repo } from './repository';

export interface TasteServiceDeps {
  db: Database;
  social: SocialService;
  media: MediaService;
  people: PeopleService;
  statistics: StatisticsService;
}

/** How many people the 15-minute job brings up to date, and how many the nightly job re-checks. */
export const REFRESH_PEOPLE_PER_RUN = 300;
export const RECHECK_PEOPLE_PER_NIGHT = 300;
const JOB_BUDGET_MS = 10 * 60_000;

/** Titles two people rated at least this far apart (out of 100) are a disagreement. */
export const DISAGREEMENT_GAP = 30;
const SHARED_LOVES_SHOWN = 6;
const DISAGREEMENTS_SHOWN = 4;
const TRAITS_SHOWN = { shared: 6, only: 4 } as const;
const CARD_TRAITS = 3;

/** How many traits of each type a profile page shows. */
const DISPLAY = {
  genres: 12,
  formats: 6,
  decades: 14,
  directors: 12,
  creators: 12,
  actors: 12,
  artists: 12,
} as const;

const KIND_LABEL: Record<StatsCategory, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
  album: 'Albums',
};

const userNotFound = () => notFound('No such user');
const round2 = (value: number) => Math.round(value * 100) / 100;
const stars = (sum: number, count: number) => (count > 0 ? round2(sum / count / 20) : null);
const keyOf = (trait: Pick<Trait, 'type' | 'id'>) => `${trait.type}|${trait.id}`;

export function createTasteService({ db, social, media, people, statistics }: TasteServiceDeps) {
  // ── Working a profile out ───────────────────────────────────────────────────

  /** The traits a person's statistics give today, with the idf of the moment. */
  async function compute(executor: DbExecutor, userId: string) {
    const { stats, totals } = await repo.statistics(executor, userId);
    const count = Math.max(1, await repo.peopleCount(executor));
    const holders = await repo.documentFrequencies(executor, stats);
    const traits = buildTraits(stats, totals, (type, id) =>
      idf(count, holders.get(`${type}|${id}`) ?? 0),
    );
    return {
      traits,
      summary: { titles: totals.titles, rated: totals.rated, ratingMean: meanRating(totals) },
    };
  }

  /**
   * Works a person's profile out from their statistics and stores it, under their tracking
   * lock (the statistics rows are written under it, so they are read whole). With `ifStale`,
   * a profile somebody else just made while this request waited for the lock is left alone.
   */
  async function refresh(userId: string, options: { ifStale?: boolean } = {}): Promise<boolean> {
    await statistics.ensureBaseline(userId);
    return db.transaction(async (tx) => {
      await trackingRepository.lockUser(tx, userId);
      if (options.ifStale && (await repo.isFresh(tx, userId))) return false;
      const { traits, summary } = await compute(tx, userId);
      await repo.replace(tx, userId, summary, traits);
      return true;
    });
  }

  /** Read-your-writes: the stored profile reflects the person's statistics as they are now. */
  async function ensureFresh(userId: string): Promise<void> {
    if (await repo.isFresh(db, userId)) return;
    await refresh(userId, { ifStale: true });
  }

  // ── Presenting ──────────────────────────────────────────────────────────────

  /** Names, slugs and pictures for traits; a genre or person that is gone is left out. */
  async function labels(
    traits: readonly Trait[],
  ): Promise<Map<string, Pick<TasteTrait, 'label' | 'slug' | 'domain' | 'imageUrl'>>> {
    const genreIds = traits
      .filter((t) => t.type === 'genre' || t.type === 'format')
      .map((t) => Number(t.id));
    const personIds = traits
      .filter((t) => ['director', 'creator', 'actor', 'artist'].includes(t.type))
      .map((t) => t.id);
    const [genres, persons] = await Promise.all([
      repo.genres(db, genreIds),
      people.summariesByIds([...new Set(personIds)]),
    ]);
    const result = new Map<string, Pick<TasteTrait, 'label' | 'slug' | 'domain' | 'imageUrl'>>();
    for (const trait of traits) {
      const key = keyOf(trait);
      if (trait.type === 'genre' || trait.type === 'format') {
        const genre = genres.get(Number(trait.id));
        if (genre)
          result.set(key, { label: genre.name, slug: genre.slug, domain: null, imageUrl: null });
      } else if (trait.type === 'decade') {
        result.set(key, { label: `${trait.id}s`, slug: null, domain: null, imageUrl: null });
      } else if (trait.type === 'kind') {
        result.set(key, {
          label: KIND_LABEL[trait.id as StatsCategory] ?? trait.id,
          slug: null,
          domain: null,
          imageUrl: null,
        });
      } else {
        const person = persons.get(trait.id);
        if (person) {
          result.set(key, {
            label: person.name,
            slug: person.slug,
            domain: person.domain,
            imageUrl: person.imageUrl,
          });
        }
      }
    }
    return result;
  }

  /** A trait as the API shows it, `strength` being its own relative strength unless told. */
  function present(
    trait: Trait,
    named: Map<string, Pick<TasteTrait, 'label' | 'slug' | 'domain' | 'imageUrl'>>,
    strength: number,
  ): TasteTrait | null {
    const name = named.get(keyOf(trait));
    if (!name) return null;
    return {
      type: trait.type,
      key: trait.id,
      ...name,
      strength,
      works: trait.works,
      average: stars(trait.ratingSum, trait.rated),
    };
  }

  /** Each trait of a person with its strength relative to the strongest of its type. */
  function ownStrengths(traits: readonly Trait[]): Map<string, number> {
    const relative = relativeStrengths(traits);
    return new Map(
      traits.map((t) => [keyOf(t), strengthOf(relative.get(keyOf(t)) ?? 0, 1)] as const),
    );
  }

  async function profileOf(userId: string, username: string): Promise<TasteProfile> {
    const [summary, stored] = await Promise.all([
      repo.summary(db, userId),
      repo.traits(db, [userId]),
    ]);
    const traits = stored.get(userId) ?? [];
    const named = await labels(traits);
    const strengths = ownStrengths(traits);
    const pick = (type: Trait['type'], limit: number) =>
      traits
        .filter((t) => t.type === type)
        .slice(0, limit)
        .flatMap((t) => {
          const shown = present(t, named, strengths.get(keyOf(t)) ?? 1);
          return shown ? [shown] : [];
        });
    const titles = summary?.titles ?? 0;
    return {
      username,
      ready: titles >= TASTE_MIN_TITLES,
      titles,
      rated: summary?.rated ?? 0,
      computedAt: summary?.computedAt ?? null,
      mix: pick('kind', 4),
      traits: {
        genres: pick('genre', DISPLAY.genres),
        formats: pick('format', DISPLAY.formats),
        decades: pick('decade', DISPLAY.decades),
        directors: pick('director', DISPLAY.directors),
        creators: pick('creator', DISPLAY.creators),
        actors: pick('actor', DISPLAY.actors),
        artists: pick('artist', DISPLAY.artists),
      },
    };
  }

  // ── Matching ────────────────────────────────────────────────────────────────

  type Scored = { userId: string; evidence: MatchEvidence; result: MatchScore };

  /** The viewer against each candidate: gathers the evidence in a few queries and scores it. */
  async function scorePairs(
    executor: DbExecutor,
    viewerId: string,
    candidateIds: readonly string[],
    peopleCount: number,
  ): Promise<Scored[]> {
    if (candidateIds.length === 0) return [];
    // One after the other: the executor may be a transaction, which has one connection.
    const side = await repo.viewerSide(executor, viewerId, peopleCount);
    const rows = await repo.evidence(
      executor,
      viewerId,
      side.ratingMean,
      candidateIds,
      peopleCount,
    );
    const dots = await repo.dots(executor, viewerId, candidateIds);
    const types = await repo.typesOf(executor, candidateIds);
    return rows.map((row) => {
      const comparable = side.ratingMean !== null && row.ratingMean !== null;
      const evidence: MatchEvidence = {
        titlesA: side.titles,
        titlesB: row.titles,
        features: {
          dots: dots.get(row.userId) ?? {},
          typesA: side.types,
          typesB: types.get(row.userId) ?? new Set(),
        },
        ratings: comparable ? row.coRated : { n: 0, xy: 0, xx: 0, yy: 0 },
        loves: {
          weightA: side.loveWeight,
          weightB: row.loveWeight,
          weightBoth: row.loveWeightBoth,
          countA: side.loveCount,
          countB: row.loveCount,
          countBoth: row.loveCountBoth,
        },
      };
      return { userId: row.userId, evidence, result: scoreMatch(evidence) };
    });
  }

  /** Works a person's list of people with a similar taste out again, if it is out of date. */
  async function refreshMatches(userId: string): Promise<void> {
    if (!(await repo.matchesAreStale(db, userId))) return;
    await db.transaction(async (tx) => {
      if (!(await repo.tryLockMatches(tx, userId))) return;
      if (!(await repo.matchesAreStale(tx, userId))) return;
      const candidates = await repo.candidates(tx, userId, CANDIDATE_LIMIT);
      const count = Math.max(1, await repo.peopleCount(tx));
      const scored = await scorePairs(tx, userId, candidates, count);
      await repo.saveMatches(
        tx,
        userId,
        scored.map((entry) => ({
          otherId: entry.userId,
          score: entry.result.score,
          confidence: entry.result.confidence,
          coRated: entry.evidence.ratings.n,
          lovedTogether: entry.evidence.loves.countBoth,
        })),
      );
      await repo.markMatchesComputed(tx, userId);
    });
  }

  const component = (result: MatchScore, key: (typeof TASTE_COMPONENTS)[number]) => {
    const part = result.parts[key];
    return {
      key,
      value: part.value === null ? null : Math.round(part.value * 100),
      weight: COMPONENT_WEIGHTS[key],
      confidence: round2(part.confidence),
    };
  };

  return {
    ensureFresh,
    refresh,
    /** Makes sure the person's list of similar people (the pairs other modules read) is current. */
    ensureMatches: refreshMatches,

    /** The stored traits of a person, strongest first within each type (a read; nothing is worked out). */
    async traitsOf(userId: string): Promise<Trait[]> {
      return (await repo.traits(db, [userId])).get(userId) ?? [];
    },

    /** How many titles a person's profile is read from, and when it was worked out. */
    summaryOf: (userId: string) => repo.summary(db, userId),

    /**
     * Traits as the API shows them (named, with their own strength, the figures they came from),
     * keyed `type|id`; one whose genre or person is gone is left out.
     */
    async describe(traits: readonly Trait[]): Promise<Map<string, TasteTrait>> {
      const named = await labels(traits);
      const strengths = ownStrengths(traits);
      const described = new Map<string, TasteTrait>();
      for (const trait of traits) {
        const shown = present(trait, named, strengths.get(keyOf(trait)) ?? 1);
        if (shown) described.set(keyOf(trait), shown);
      }
      return described;
    },

    /**
     * A person's taste as the viewer may see it. It needs both their diary and their ratings to
     * be open to the viewer (the profile is read from both); otherwise it is a 404, like the
     * statistics.
     */
    async profile(viewer: Viewer | null, username: string): Promise<TasteProfile> {
      const { owner, view } = await social.sectionOwner(viewer?.userId ?? null, username, 'diary');
      if (!view.ratings) throw userNotFound();
      await ensureFresh(owner.id);
      return profileOf(owner.id, owner.username);
    },

    /**
     * How well the viewer's taste matches another person's, worked out afresh with the reasons:
     * what both love, where they rate far apart, what both lean towards and what only one does.
     * Open to whoever may see that person's diary and ratings.
     */
    async match(viewer: Viewer, username: string): Promise<TasteMatch> {
      const { owner, view } = await social.sectionOwner(viewer.userId, username, 'diary');
      if (!view.ratings) throw userNotFound();
      if (owner.id === viewer.userId) {
        throw badRequest('A taste match compares you with someone else');
      }
      await Promise.all([ensureFresh(viewer.userId), ensureFresh(owner.id)]);
      const [mine, theirs, count] = await Promise.all([
        repo.summary(db, viewer.userId),
        repo.summary(db, owner.id),
        repo.peopleCount(db),
      ]);
      const yourTitles = mine?.titles ?? 0;
      const theirTitles = theirs?.titles ?? 0;
      const base = {
        username: owner.username,
        need: TASTE_MIN_TITLES,
        yourTitles,
        theirTitles,
      };
      const empty = {
        score: null,
        confidence: 0,
        components: [],
        coRated: 0,
        lovedTogether: 0,
        sharedLoves: [],
        disagreements: [],
        sharedTraits: [],
        theirs: [],
        yours: [],
      };
      if (yourTitles < TASTE_MIN_TITLES) return { ...base, ...empty, status: 'you_need_more' };
      if (theirTitles < TASTE_MIN_TITLES) return { ...base, ...empty, status: 'they_need_more' };

      const peopleCount = Math.max(1, count);
      const [scored] = await scorePairs(db, viewer.userId, [owner.id], peopleCount);
      if (!scored) return { ...base, ...empty, status: 'they_need_more' };
      const { evidence, result } = scored;

      const [rated, loves, traitsByUser] = await Promise.all([
        repo.coRated(db, viewer.userId, owner.id),
        repo.lovedTogether(db, viewer.userId, owner.id, peopleCount, SHARED_LOVES_SHOWN),
        repo.traits(db, [viewer.userId, owner.id]),
      ]);
      const apart = rated
        .filter((row) => Math.abs((row.you ?? 0) - (row.them ?? 0)) >= DISAGREEMENT_GAP)
        .sort(
          (a, b) =>
            Math.abs((b.you ?? 0) - (b.them ?? 0)) - Math.abs((a.you ?? 0) - (a.them ?? 0)) ||
            a.media_id.localeCompare(b.media_id),
        )
        .slice(0, DISAGREEMENTS_SHOWN);

      const yours = traitsByUser.get(viewer.userId) ?? [];
      const theirTraits = traitsByUser.get(owner.id) ?? [];
      const compared = compareTraits(yours, theirTraits, TRAITS_SHOWN);
      const [summaries, named] = await Promise.all([
        media.summariesByIds([...new Set([...loves, ...apart].map((row) => row.media_id))]),
        labels([...yours, ...theirTraits]),
      ]);
      const summaryById = new Map(summaries.map((summary) => [summary.id, summary]));
      const titles = (rows: typeof loves): TasteSharedTitle[] =>
        rows.flatMap((row) => {
          const summary = summaryById.get(row.media_id);
          return summary ? [{ media: summary, you: row.you, them: row.them }] : [];
        });
      const yourStrengths = ownStrengths(yours);
      const theirStrengths = ownStrengths(theirTraits);
      const shown = (
        entries: Array<{ trait: Trait }>,
        strengths: Map<string, number>,
        source: Map<string, Trait>,
      ) =>
        entries.flatMap(({ trait }) => {
          const own = source.get(keyOf(trait)) ?? trait;
          const item = present(own, named, strengths.get(keyOf(trait)) ?? 1);
          return item ? [item] : [];
        });
      const theirsByKey = new Map(theirTraits.map((t) => [keyOf(t), t]));
      const yoursByKey = new Map(yours.map((t) => [keyOf(t), t]));

      await repo.saveMatches(db, viewer.userId, [
        {
          otherId: owner.id,
          score: result.score,
          confidence: result.confidence,
          coRated: evidence.ratings.n,
          lovedTogether: evidence.loves.countBoth,
        },
      ]);

      return {
        ...base,
        status: 'ready',
        score: result.score,
        confidence: round2(result.confidence),
        components: TASTE_COMPONENTS.map((key) => component(result, key)),
        coRated: evidence.ratings.n,
        lovedTogether: evidence.loves.countBoth,
        sharedLoves: titles(loves),
        disagreements: titles(apart),
        sharedTraits: compared.shared.flatMap(({ trait, strength }) => {
          const item = present(
            theirsByKey.get(keyOf(trait)) ?? trait,
            named,
            strengthOf(strength, 1),
          );
          return item ? [item] : [];
        }),
        theirs: shown(compared.onlyB, theirStrengths, theirsByKey),
        yours: shown(compared.onlyA, yourStrengths, yoursByKey),
      };
    },

    /**
     * People whose taste is closest to the viewer's, best first: only people the viewer may be
     * offered (their diary and ratings are open to the viewer, no block or mute, not already
     * followed). The scores are worked out when the list is opened, at most every few hours.
     */
    async peopleLikeYou(viewer: Viewer, limit: number): Promise<TastePeople> {
      await ensureFresh(viewer.userId);
      const mine = await repo.summary(db, viewer.userId);
      const titles = mine?.titles ?? 0;
      if (titles < TASTE_MIN_TITLES) {
        return { ready: false, need: TASTE_MIN_TITLES, titles, items: [] };
      }
      await refreshMatches(viewer.userId);
      const rows = await repo.people(db, viewer.userId, limit);
      const ids = rows.map((row) => row.other_id);
      const [users, traitsByUser] = await Promise.all([
        social.summariesByIds(ids),
        repo.traits(db, [viewer.userId, ...ids]),
      ]);
      const yours = traitsByUser.get(viewer.userId) ?? [];
      const shared = new Map(
        ids.map((id) => [
          id,
          compareTraits(yours, traitsByUser.get(id) ?? [], { shared: CARD_TRAITS, only: 0 }).shared,
        ]),
      );
      const named = await labels([...shared.values()].flatMap((list) => list.map((e) => e.trait)));
      return {
        ready: true,
        need: TASTE_MIN_TITLES,
        titles,
        items: rows.flatMap((row) => {
          const user = users.get(row.other_id);
          if (!user) return [];
          return [
            {
              user,
              score: row.score,
              confidence: round2(row.confidence),
              coRated: row.co_rated,
              lovedTogether: row.loved_together,
              traits: (shared.get(row.other_id) ?? []).flatMap(({ trait }) => {
                const name = named.get(keyOf(trait));
                return name ? [name.label] : [];
              }),
              computedAt: row.computed_at,
            },
          ];
        }),
      };
    },

    /**
     * How many stored traits differ from a fresh work-out (0 = exact). Reads only; for tests
     * and for operators asking "is this person's profile right?".
     */
    async verify(userId: string): Promise<number> {
      const fresh = (await compute(db, userId)).traits;
      const stored = (await repo.traits(db, [userId])).get(userId) ?? [];
      const byKey = new Map(stored.map((t) => [keyOf(t), t]));
      let wrong = Math.abs(fresh.length - stored.length);
      for (const trait of fresh) {
        const have = byKey.get(keyOf(trait));
        if (
          !have ||
          Math.abs(have.weight - trait.weight) > 1e-4 ||
          have.works !== trait.works ||
          have.rated !== trait.rated ||
          have.ratingSum !== trait.ratingSum
        ) {
          wrong += 1;
        }
      }
      return wrong;
    },

    /** Every 15 minutes: works out the profile of those whose statistics changed since. */
    async refreshDue(
      options: { limit?: number; budgetMs?: number } = {},
    ): Promise<{ refreshed: number }> {
      const deadline = Date.now() + (options.budgetMs ?? JOB_BUDGET_MS);
      const due = await repo.due(db, options.limit ?? REFRESH_PEOPLE_PER_RUN);
      let refreshed = 0;
      for (const userId of due) {
        if (Date.now() > deadline) break;
        if (await refresh(userId, { ifStale: true })) refreshed += 1;
      }
      return { refreshed };
    },

    /**
     * Nightly: counts how many people have each trait afresh (a trait's rarity), re-works the
     * profiles made longest ago (so they follow the new counts, a rotation), and drops old
     * match caches.
     */
    async maintain(
      options: { limit?: number; budgetMs?: number } = {},
    ): Promise<{ traits: number; rechecked: number; matchesDeleted: number }> {
      const deadline = Date.now() + (options.budgetMs ?? JOB_BUDGET_MS);
      const traits = await db.transaction((tx) => repo.refreshDocumentFrequencies(tx));
      const oldest = await repo.oldest(db, options.limit ?? RECHECK_PEOPLE_PER_NIGHT);
      let rechecked = 0;
      for (const userId of oldest) {
        if (Date.now() > deadline) break;
        await refresh(userId);
        rechecked += 1;
      }
      const matchesDeleted = await repo.deleteOldMatches(db);
      return { traits, rechecked, matchesDeleted };
    },
  };
}

export type TasteService = ReturnType<typeof createTasteService>;
