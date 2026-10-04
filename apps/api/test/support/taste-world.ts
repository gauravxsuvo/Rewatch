import type { StatsCategory, TasteType } from '@rewatch/contracts';
import {
  buildTraits,
  idf,
  type FeatureEvidence,
  type FeatureStat,
  type LoveEvidence,
  type MatchEvidence,
  type RatingEvidence,
  type Totals,
  type Trait,
} from '../../src/modules/taste/algorithm';

/**
 * A tiny catalog and its viewers, in memory, with the evidence of a match worked out
 * the slow, obvious way. The database implementation of the same evidence is compared
 * with this one, and the algorithm's personas are written against it.
 */

export type World = {
  works: Map<string, Work>;
  people: Map<string, Viewer>;
};

export type Work = {
  id: string;
  category: StatsCategory;
  genres?: string[];
  formats?: string[];
  decade: number;
  director?: string;
  creator?: string;
  artist?: string;
  cast?: string[];
};

export type Seen = { rating?: number; liked?: boolean; completed?: boolean };

export type Viewer = { name: string; seen: Map<string, Seen> };

export const LOVE_RATING = 80;

export function createWorld(works: Work[]): World {
  return { works: new Map(works.map((work) => [work.id, work])), people: new Map() };
}

export function person(
  world: World,
  name: string,
  seen: Record<string, Seen | number | 'liked' | 'watched'>,
): Viewer {
  const entries = new Map<string, Seen>();
  for (const [id, value] of Object.entries(seen)) {
    if (!world.works.has(id)) throw new Error(`unknown work ${id}`);
    entries.set(
      id,
      typeof value === 'number'
        ? { rating: value, completed: true }
        : value === 'liked'
          ? { liked: true }
          : value === 'watched'
            ? { completed: true }
            : value,
    );
  }
  const viewer = { name, seen: entries };
  world.people.set(name, viewer);
  return viewer;
}

/** A work counts for a person when they rated it or marked it watched (as in the statistics). */
const counts = (seen: Seen) => seen.rating !== undefined || seen.completed === true;

export function statsOf(world: World, viewer: Viewer): { stats: FeatureStat[]; totals: Totals } {
  const bucket = new Map<string, FeatureStat>();
  const totals: Totals = { titles: 0, rated: 0, ratingSum: 0 };
  const add = (type: TasteType, id: string, seen: Seen) => {
    const key = `${type}|${id}`;
    const stat = bucket.get(key) ?? { type, id, works: 0, rated: 0, ratingSum: 0 };
    stat.works += 1;
    if (seen.rating !== undefined) {
      stat.rated += 1;
      stat.ratingSum += seen.rating;
    }
    bucket.set(key, stat);
  };
  for (const [id, seen] of viewer.seen) {
    if (!counts(seen)) continue;
    const work = world.works.get(id)!;
    totals.titles += 1;
    if (seen.rating !== undefined) {
      totals.rated += 1;
      totals.ratingSum += seen.rating;
    }
    add('kind', work.category, seen);
    for (const genre of work.genres ?? []) add('genre', genre, seen);
    for (const format of work.formats ?? []) add('format', format, seen);
    add('decade', String(work.decade), seen);
    if (work.director) add('director', work.director, seen);
    if (work.creator) add('creator', work.creator, seen);
    if (work.artist) add('artist', work.artist, seen);
    for (const actor of work.cast ?? []) add('actor', actor, seen);
  }
  return { stats: [...bucket.values()], totals };
}

/** How many people have a trait, counted from their unpruned statistics. */
export function documentFrequencies(world: World): Map<string, number> {
  const holders = new Map<string, number>();
  for (const viewer of world.people.values()) {
    for (const trait of traitsOf(world, viewer, () => 1)) {
      const key = `${trait.type}|${trait.id}`;
      holders.set(key, (holders.get(key) ?? 0) + 1);
    }
  }
  return holders;
}

export function traitsOf(
  world: World,
  viewer: Viewer,
  idfOf: (type: TasteType, id: string) => number,
): Trait[] {
  const { stats, totals } = statsOf(world, viewer);
  return buildTraits(stats, totals, idfOf);
}

/** The traits of everyone, weighted by how rare each is among the people of the world. */
export function dna(world: World): Map<string, Trait[]> {
  const holders = documentFrequencies(world);
  const people = world.people.size;
  const idfOf = (type: TasteType, id: string) => idf(people, holders.get(`${type}|${id}`) ?? 0);
  return new Map([...world.people].map(([name, viewer]) => [name, traitsOf(world, viewer, idfOf)]));
}

/** How little seen a title is: `idf` over the larger of its raters, completers and likers. */
export function itemIdfs(world: World): Map<string, number> {
  const result = new Map<string, number>();
  for (const id of world.works.keys()) {
    let rated = 0;
    let completed = 0;
    let liked = 0;
    for (const viewer of world.people.values()) {
      const seen = viewer.seen.get(id);
      if (!seen) continue;
      if (seen.rating !== undefined) rated += 1;
      if (seen.completed) completed += 1;
      if (seen.liked) liked += 1;
    }
    result.set(id, idf(world.people.size, Math.max(rated, completed, liked)));
  }
  return result;
}

const loved = (seen: Seen) =>
  (seen.rating !== undefined && seen.rating >= LOVE_RATING) || seen.liked === true;

export function evidenceBetween(world: World, nameA: string, nameB: string): MatchEvidence {
  const a = world.people.get(nameA)!;
  const b = world.people.get(nameB)!;
  const traits = dna(world);
  const traitsA = traits.get(nameA)!;
  const traitsB = traits.get(nameB)!;
  const statsA = statsOf(world, a);
  const statsB = statsOf(world, b);

  const typesA = new Set(traitsA.map((trait) => trait.type));
  const typesB = new Set(traitsB.map((trait) => trait.type));
  const dots: FeatureEvidence['dots'] = {};
  const weightsB = new Map(traitsB.map((trait) => [`${trait.type}|${trait.id}`, trait.weight]));
  for (const trait of traitsA) {
    const other = weightsB.get(`${trait.type}|${trait.id}`);
    if (other !== undefined) dots[trait.type] = (dots[trait.type] ?? 0) + trait.weight * other;
  }

  const meanA = statsA.totals.rated > 0 ? statsA.totals.ratingSum / statsA.totals.rated : null;
  const meanB = statsB.totals.rated > 0 ? statsB.totals.ratingSum / statsB.totals.rated : null;
  const ratings: RatingEvidence = { n: 0, xy: 0, xx: 0, yy: 0 };
  if (meanA !== null && meanB !== null) {
    for (const [id, seenA] of a.seen) {
      const seenB = b.seen.get(id);
      if (seenA.rating === undefined || seenB?.rating === undefined) continue;
      const x = seenA.rating - meanA;
      const y = seenB.rating - meanB;
      ratings.n += 1;
      ratings.xy += x * y;
      ratings.xx += x * x;
      ratings.yy += y * y;
    }
  }

  const idfs = itemIdfs(world);
  const loves: LoveEvidence = {
    weightA: 0,
    weightB: 0,
    weightBoth: 0,
    countA: 0,
    countB: 0,
    countBoth: 0,
  };
  for (const [id, seen] of a.seen) {
    if (!loved(seen)) continue;
    loves.countA += 1;
    loves.weightA += idfs.get(id)!;
    if (b.seen.get(id) && loved(b.seen.get(id)!)) {
      loves.countBoth += 1;
      loves.weightBoth += idfs.get(id)!;
    }
  }
  for (const [id, seen] of b.seen) {
    if (!loved(seen)) continue;
    loves.countB += 1;
    loves.weightB += idfs.get(id)!;
  }

  return {
    titlesA: statsA.totals.titles,
    titlesB: statsB.totals.titles,
    features: { dots, typesA, typesB },
    ratings,
    loves,
  };
}
