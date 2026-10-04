import {
  TASTE_COMPONENTS,
  TASTE_MIN_PERSON_WORKS,
  TASTE_TRAIT_LIMITS,
  TASTE_TYPES,
  type TasteComponent,
  type TasteType,
} from '@rewatch/contracts';

/**
 * Taste, as arithmetic (ADR-057). Nothing here touches the database: the repository
 * gathers the numbers, these functions turn them into a person's traits and into
 * the score of two people, so every rule can be tested on its own.
 *
 * Two ideas carry it:
 *  - **distinctive beats common.** Everyone has watched drama and nobody is defined
 *    by it, so a trait's weight is multiplied by its inverse document frequency, how
 *    rare it is among the people who have a taste profile; sharing a niche director
 *    says more than sharing Christopher Nolan;
 *  - **evidence earns the score.** A match is three parts (what they lean towards,
 *    how they rate what both saw, what both love), each carrying a confidence that
 *    grows with the evidence behind it, and the whole is pulled towards zero while
 *    that evidence is thin: three shared ratings can never read as a perfect match.
 */

// ── Taste DNA ────────────────────────────────────────────────────────────────

/** What the statistics say about one feature (a genre, a director…) of a person's titles. */
export type FeatureStat = {
  type: TasteType;
  id: string;
  /** Distinct titles with the feature. */
  works: number;
  /** Of them, the ones rated, and their ratings added up (10–100 each). */
  rated: number;
  ratingSum: number;
};

export type Totals = { titles: number; rated: number; ratingSum: number };

/** One thread of a person's taste: `weight` is relative within its type (unit length per type). */
export type Trait = FeatureStat & { weight: number };

/** The mean rating (10–100) of a person's rated titles; null when they have rated none. */
export const meanRating = (totals: Totals): number | null =>
  totals.rated > 0 ? totals.ratingSum / totals.rated : null;

/**
 * Smooth inverse document frequency: 1 for what everyone has, `1 + ln(people + 1)` for
 * what nobody else has. `holders` is how many people have it, the person themselves
 * included, so it is never more than `people`.
 */
export function idf(people: number, holders: number): number {
  return 1 + Math.log(Math.max(1, (people + 1) / (holders + 1)));
}

/** Pseudo-ratings at the person's own mean that damp a lift measured on few ratings. */
export const LIFT_PRIOR = 3;
/** Rating points a trait is above the person's mean for its weight to rise by half. */
export const LIFT_SCALE = 50;

/**
 * How much more (or less) than their average the person likes this trait: 1 when they
 * rated none of it, up to 1.5 when they rate it far above their own mean, down to 0.5
 * far below. Measured against their own mean so a generous rater is not a fan of everything.
 */
export function affinity(stat: Pick<FeatureStat, 'rated' | 'ratingSum'>, mean: number | null) {
  if (mean === null || stat.rated === 0) return 1;
  const average = stat.ratingSum / stat.rated;
  const lift = ((average - mean) * stat.rated) / (stat.rated + LIFT_PRIOR);
  return 1 + Math.max(-0.5, Math.min(0.5, lift / LIFT_SCALE));
}

const PERSON_TYPES: readonly TasteType[] = ['director', 'creator', 'actor', 'artist'];

/**
 * A person's traits from their statistics. Within a type a trait's weight is
 * `sqrt(titles) × idf × affinity`, the strongest `TASTE_TRAIT_LIMITS[type]` are kept
 * (a person is a trait only from two titles), and each type is scaled to unit length
 * so that the cosine of two people's traits of one type is a plain dot product.
 * Ties are broken by more titles, then by key, so the result never depends on row order.
 */
export function buildTraits(
  stats: readonly FeatureStat[],
  totals: Totals,
  idfOf: (type: TasteType, id: string) => number,
): Trait[] {
  const mean = meanRating(totals);
  const byType = new Map<TasteType, Array<Trait & { raw: number }>>();
  for (const stat of stats) {
    if (stat.works <= 0) continue;
    if (PERSON_TYPES.includes(stat.type) && stat.works < TASTE_MIN_PERSON_WORKS) continue;
    const raw = Math.sqrt(stat.works) * idfOf(stat.type, stat.id) * affinity(stat, mean);
    const list = byType.get(stat.type) ?? [];
    list.push({ ...stat, weight: 0, raw });
    byType.set(stat.type, list);
  }
  const result: Trait[] = [];
  for (const type of TASTE_TYPES) {
    const list = byType.get(type);
    if (!list) continue;
    list.sort((a, b) => b.raw - a.raw || b.works - a.works || a.id.localeCompare(b.id));
    const kept = list.slice(0, TASTE_TRAIT_LIMITS[type]);
    const length = Math.sqrt(kept.reduce((sum, trait) => sum + trait.raw * trait.raw, 0));
    for (const { raw, ...trait } of kept) {
      result.push({ ...trait, weight: length > 0 ? raw / length : 0 });
    }
  }
  return result;
}

/** 1–100: a trait's weight relative to the strongest of its type (that one reads 100). */
export function strengthOf(weight: number, strongest: number): number {
  if (strongest <= 0) return 1;
  return Math.max(1, Math.min(100, Math.round((weight / strongest) * 100)));
}

// ── Taste Match ──────────────────────────────────────────────────────────────

/** The most each part can add to the score (sums to 1). */
export const COMPONENT_WEIGHTS: Record<TasteComponent, number> = {
  features: 0.4,
  ratings: 0.3,
  loves: 0.3,
};

/** How much each type of trait counts in the "what they lean towards" part. */
export const TYPE_WEIGHTS: Record<TasteType, number> = {
  kind: 0.5,
  genre: 3,
  format: 1,
  decade: 1,
  director: 2,
  creator: 1,
  actor: 1,
  artist: 2,
};

/**
 * A part earns `1 − exp(−n / scale)` of its weight from `n` items of evidence: the titles
 * the smaller profile is built from, the titles both rated, the titles both love. Half is
 * earned at about 0.7 × scale, nine tenths at 2.3 × scale.
 */
export const CONFIDENCE_SCALE = { features: 8, ratings: 5, loves: 3 } as const;
/** Fewer titles rated by both than this and ratings say nothing. */
export const MIN_CO_RATED = 3;

/** The numbers of two people's traits: the dot product per type and which types each has. */
export type FeatureEvidence = {
  /** Σ weightA × weightB over the traits of the type both have (unit length each, so a cosine). */
  dots: Partial<Record<TasteType, number>>;
  typesA: ReadonlySet<TasteType>;
  typesB: ReadonlySet<TasteType>;
};

/**
 * The titles both rated, centred on each person's own mean rating (so a harsh and a
 * generous rater who rank the same way agree): n pairs, Σxy, Σxx, Σyy of the deviations.
 */
export type RatingEvidence = { n: number; xy: number; xx: number; yy: number };

/**
 * The titles each loves (rated four stars or more, or liked), each weighted by how
 * little seen it is: Σ over A's, over B's, and over those both love, with their counts.
 */
export type LoveEvidence = {
  weightA: number;
  weightB: number;
  weightBoth: number;
  countA: number;
  countB: number;
  countBoth: number;
};

export type MatchEvidence = {
  titlesA: number;
  titlesB: number;
  features: FeatureEvidence;
  ratings: RatingEvidence;
  loves: LoveEvidence;
};

/** `value` is a similarity (−1 to 1 for ratings, 0 to 1 otherwise); null when there is nothing to compare. */
export type PartScore = { value: number | null; confidence: number };

export type MatchScore = {
  /** 0–100. */
  score: number;
  /** 0–1: how much of the score the evidence could support (0 = none, 1 = plenty). */
  confidence: number;
  parts: Record<TasteComponent, PartScore>;
};

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const confidenceOf = (n: number, scale: number) => (n <= 0 ? 0 : 1 - Math.exp(-n / scale));

/** A weighted mean of the cosines of the types both people have; null with none in common. */
export function featureSimilarity(evidence: FeatureEvidence): number | null {
  let total = 0;
  let weights = 0;
  for (const type of Object.keys(TYPE_WEIGHTS) as TasteType[]) {
    if (!evidence.typesA.has(type) || !evidence.typesB.has(type)) continue;
    weights += TYPE_WEIGHTS[type];
    total += TYPE_WEIGHTS[type] * clamp01(evidence.dots[type] ?? 0);
  }
  return weights > 0 ? total / weights : null;
}

/**
 * Mean-centred cosine of the ratings both gave (Pearson-like), from −1 (opposite
 * opinions) to 1 (the same ones). Null when fewer than `MIN_CO_RATED` titles were rated
 * by both, or one of them rated all of them exactly at their own mean (no opinion to compare).
 */
export function ratingAgreement(evidence: RatingEvidence): number | null {
  if (evidence.n < MIN_CO_RATED || evidence.xx <= 1e-9 || evidence.yy <= 1e-9) return null;
  return Math.max(-1, Math.min(1, evidence.xy / Math.sqrt(evidence.xx * evidence.yy)));
}

/** Rarity-weighted overlap of what each loves (a cosine of two sets); null when either loves nothing. */
export function loveOverlap(evidence: LoveEvidence): number | null {
  if (evidence.countA === 0 || evidence.countB === 0) return null;
  if (evidence.weightA <= 0 || evidence.weightB <= 0) return null;
  return clamp01(evidence.weightBoth / Math.sqrt(evidence.weightA * evidence.weightB));
}

/**
 * The score of two people: each part adds at most its weight, and earns it only as far
 * as its evidence goes, so little evidence can only ever give a low score and one more
 * thing in common never lowers it. Opposite opinions on what both rated subtract (never
 * below zero). Symmetric by construction: swapping the two people changes nothing.
 */
export function scoreMatch(evidence: MatchEvidence): MatchScore {
  const parts: Record<TasteComponent, PartScore> = {
    features: {
      value: featureSimilarity(evidence.features),
      confidence: confidenceOf(
        Math.min(evidence.titlesA, evidence.titlesB),
        CONFIDENCE_SCALE.features,
      ),
    },
    ratings: {
      value: ratingAgreement(evidence.ratings),
      confidence: confidenceOf(evidence.ratings.n, CONFIDENCE_SCALE.ratings),
    },
    loves: {
      value: loveOverlap(evidence.loves),
      confidence: confidenceOf(evidence.loves.countBoth, CONFIDENCE_SCALE.loves),
    },
  };
  let total = 0;
  let confidence = 0;
  for (const key of TASTE_COMPONENTS) {
    const part = parts[key];
    if (part.value === null) {
      part.confidence = 0;
      continue;
    }
    total += COMPONENT_WEIGHTS[key] * part.confidence * part.value;
    confidence += COMPONENT_WEIGHTS[key] * part.confidence;
  }
  return { score: Math.round(100 * clamp01(total)), confidence, parts };
}

// ── Explanations ─────────────────────────────────────────────────────────────

/** A trait's strength within its type, for comparing two people (the strongest of a type is 1). */
export function relativeStrengths(traits: readonly Trait[]): Map<string, number> {
  const strongest = new Map<TasteType, number>();
  for (const trait of traits) {
    strongest.set(trait.type, Math.max(strongest.get(trait.type) ?? 0, trait.weight));
  }
  return new Map(
    traits.map((trait) => [
      `${trait.type}|${trait.id}`,
      trait.weight / (strongest.get(trait.type) ?? 1),
    ]),
  );
}

export type TraitComparison = {
  shared: Array<{ trait: Trait; strength: number }>;
  onlyA: Array<{ trait: Trait; strength: number }>;
  onlyB: Array<{ trait: Trait; strength: number }>;
};

/**
 * What two people lean towards together, and what marks one and not the other. A trait is
 * shared when both lean towards it (relative strength at least `SHARED_AT`), and
 * "only" one person's when theirs is at least `ONLY_AT` and the other's below `ABSENT_BELOW`.
 * The kind of thing watched is left out (it is shown as the mix).
 */
export const SHARED_AT = 0.3;
export const ONLY_AT = 0.5;
export const ABSENT_BELOW = 0.15;

export function compareTraits(
  a: readonly Trait[],
  b: readonly Trait[],
  limit: { shared: number; only: number },
): TraitComparison {
  const strengthsA = relativeStrengths(a);
  const strengthsB = relativeStrengths(b);
  const key = (trait: Trait) => `${trait.type}|${trait.id}`;
  const shared: TraitComparison['shared'] = [];
  const onlyA: TraitComparison['onlyA'] = [];
  const onlyB: TraitComparison['onlyB'] = [];
  for (const trait of a) {
    if (trait.type === 'kind') continue;
    const mine = strengthsA.get(key(trait)) ?? 0;
    const theirs = strengthsB.get(key(trait)) ?? 0;
    if (mine >= SHARED_AT && theirs >= SHARED_AT) {
      shared.push({ trait, strength: Math.min(mine, theirs) });
    } else if (mine >= ONLY_AT && theirs < ABSENT_BELOW) {
      onlyA.push({ trait, strength: mine - theirs });
    }
  }
  for (const trait of b) {
    if (trait.type === 'kind') continue;
    const mine = strengthsB.get(key(trait)) ?? 0;
    const theirs = strengthsA.get(key(trait)) ?? 0;
    if (mine >= ONLY_AT && theirs < ABSENT_BELOW) onlyB.push({ trait, strength: mine - theirs });
  }
  const order = <T extends { trait: Trait; strength: number }>(list: T[], count: number) =>
    list
      .sort(
        (x, y) =>
          y.strength - x.strength ||
          y.trait.works - x.trait.works ||
          key(x.trait).localeCompare(key(y.trait)),
      )
      .slice(0, count);
  return {
    shared: order(shared, limit.shared),
    onlyA: order(onlyA, limit.only),
    onlyB: order(onlyB, limit.only),
  };
}
