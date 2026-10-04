import { TASTE_TYPES, type RecommendationSource, type TasteType } from '@rewatch/contracts';
import { TYPE_WEIGHTS } from '../taste/algorithm';

/**
 * Recommendations, as arithmetic (ADR-063). Nothing here touches the database: the
 * repository gathers what each candidate has in common with the person, these functions turn
 * it into a score and the reasons behind it.
 *
 * A pick rests on four independent signals, each from 0 to 1 (the people one may be
 * negative) and each earning its share of the score:
 *  - **content**: how much of the work (its genres, formats, decade, kind and the people
 *    behind it) lies where the person's taste does: the cosine of the work with the person's
 *    traits, per type, weighted as a match between two people is;
 *  - **neighbours**: what people with a similar taste thought of it, each opinion counting
 *    as much as the people are alike, against what the person's own mean is, and
 *    discounted while few of them have rated it;
 *  - **following**: how many of the people they follow loved it;
 *  - **related**: it is a sequel, a remake or the soundtrack of something they loved.
 * The sum is scaled by how well the work is rated, so between two equal fits the better
 * work comes first. Each signal can raise a score and only the neighbours' dislike can lower
 * it, which is what makes "one more reason" never hurt a pick.
 */

/** What each signal earns of the score when it is full; sums to 1. */
export const SIGNAL_WEIGHTS = {
  content: 0.4,
  neighbours: 0.25,
  following: 0.2,
  related: 0.15,
} as const;

/** The share of the score a work with the worst rating keeps (the best keeps all of it). */
export const QUALITY_FLOOR = 0.6;
/** A work scoring less than this is not a pick. */
export const MIN_SCORE = 0.1;
/** A signal is named as a source from this much of the score. */
const SOURCE_FROM = 0.02;

/** Weight, in neighbours, of the doubt that counts against an opinion with few behind it. */
export const NEIGHBOUR_PRIOR = 1;
/** People followed who loved it: `1 − exp(−n / scale)`. */
export const FOLLOWING_SCALE = 2;
/** Rating points (out of 100) above or below a neighbour's own mean that count as fully for or against. */
export const NEIGHBOUR_RANGE = 30;
/** A work rated at least this (four stars) or liked is loved. */
export const LOVED_AT = 80;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

// ── Quality ──────────────────────────────────────────────────────────────────

/**
 * 0–1 from a work's Bayesian average rating (0–100, 70 when nobody rated it): 40 or less is
 * 0, 100 is 1, so an unrated work sits in the middle and a badly rated one at the bottom.
 */
export function quality(acclaim: number): number {
  return clamp((acclaim - 40) / 60, 0, 1);
}

// ── Content ──────────────────────────────────────────────────────────────────

/** What a work has of one type of trait: how many, and the sum of the person's weights of those it matches. */
export type TypeEvidence = { n: number; dot: number };

/** One feature of a work, in the vocabulary of taste (a genre id, a person id, a decade, a kind). */
export type WorkFeature = { type: TasteType; id: string };

export type TraitMatch = { type: TasteType; id: string; weight: number };

/**
 * A work's features set against a person's traits (`weights` is keyed `type|id`): per type how
 * many features the work has and the sum of the person's weights of those they share, and the
 * shared ones. A feature listed twice counts once.
 */
export function workEvidence(
  features: readonly WorkFeature[],
  weights: ReadonlyMap<string, number>,
): { byType: Partial<Record<TasteType, TypeEvidence>>; matches: TraitMatch[] } {
  const byType: Partial<Record<TasteType, TypeEvidence>> = {};
  const matches: TraitMatch[] = [];
  const seen = new Set<string>();
  for (const feature of features) {
    const key = `${feature.type}|${feature.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const evidence = (byType[feature.type] ??= { n: 0, dot: 0 });
    evidence.n += 1;
    const weight = weights.get(key);
    if (weight) {
      evidence.dot += weight;
      matches.push({ type: feature.type, id: feature.id, weight });
    }
  }
  return { byType, matches };
}

/**
 * How well a work fits a person's taste, from 0 to 1. Per type the work is a binary vector of
 * unit length and the person's traits have unit length too, so the cosine is the sum of the
 * person's weights of the work's traits over `√n`. A type counts only when both the person
 * and the work have traits of it (a work with no credits imported is not marked down for
 * them), and a trait of the work the person lacks counts against it.
 */
export function contentFit(
  byType: Partial<Record<TasteType, TypeEvidence>>,
  personTypes: ReadonlySet<TasteType>,
): number {
  let sum = 0;
  let total = 0;
  for (const type of TASTE_TYPES) {
    const evidence = byType[type];
    if (!evidence || evidence.n <= 0 || !personTypes.has(type)) continue;
    sum += TYPE_WEIGHTS[type] * clamp(evidence.dot / Math.sqrt(evidence.n), 0, 1);
    total += TYPE_WEIGHTS[type];
  }
  return total > 0 ? sum / total : 0;
}

// ── People like you ──────────────────────────────────────────────────────────

/** A rating (10–100) against its owner's own mean, from −1 (well below) to 1 (well above); a like is 1. */
export function opinion(rating: number | null, mean: number | null, liked: boolean): number {
  if (liked) return 1;
  if (rating === null) return 0;
  return clamp((rating - (mean ?? 70)) / NEIGHBOUR_RANGE, -1, 1);
}

export type NeighbourOpinion = {
  /** How alike they are (0–1: their match score over 100). */
  similarity: number;
  /** −1 to 1, from `opinion`. */
  value: number;
};

/**
 * What similar people made of it: the opinions averaged by how alike they are, with a doubt
 * of `NEIGHBOUR_PRIOR` neighbours at zero so that one person's word is a hint and ten
 * people's is nearly a verdict. −1 to 1.
 */
export function neighbourFit(opinions: readonly NeighbourOpinion[]): number {
  let sum = 0;
  let weight = NEIGHBOUR_PRIOR;
  for (const o of opinions) {
    sum += o.similarity * o.value;
    weight += o.similarity;
  }
  return sum / weight;
}

/** 0–1 from how many of the people they follow loved it. */
export function followingFit(count: number): number {
  return count > 0 ? 1 - Math.exp(-count / FOLLOWING_SCALE) : 0;
}

// ── Related ──────────────────────────────────────────────────────────────────

/** How much of a loved work's pull passes to a work related to it. */
export const RELATION_STRENGTH: Record<string, number> = {
  sequel_of: 1,
  prequel_of: 1,
  remake_of: 0.8,
  adaptation_of: 0.8,
  spin_off_of: 0.8,
  soundtrack_of: 0.8,
  version_of: 0.6,
  appears_on: 0.5,
  related: 0.5,
};

/**
 * 0–1: related to something the person loved. A like is full love, a rating of 100 as well, 80 (the
 * least that counts as loved) a third of it and 70 or less none.
 */
export function relatedFit(relation: string, rating: number | null, liked: boolean): number {
  const loved = liked ? 1 : rating === null ? 0 : clamp((rating - 70) / 30, 0, 1);
  return (RELATION_STRENGTH[relation] ?? 0.5) * loved;
}

// ── The score ────────────────────────────────────────────────────────────────

export type Signals = {
  content: number;
  /** −1 to 1. */
  neighbours: number;
  following: number;
  related: number;
};

export type Scored = {
  /** 0–1 and a little more: the signals' shares, scaled by the work's rating. */
  score: number;
  /** The signals that carry it, strongest first. */
  sources: Exclude<RecommendationSource, 'popular'>[];
};

/**
 * The shares of the signals added up and scaled by quality. A signal that earns nothing is
 * not a source; there is always at least the strongest one. A score of zero or less means
 * the work is not a pick.
 */
export function scorePick(signals: Signals, quality01: number): Scored {
  const shares = {
    content: SIGNAL_WEIGHTS.content * signals.content,
    neighbours: SIGNAL_WEIGHTS.neighbours * signals.neighbours,
    following: SIGNAL_WEIGHTS.following * signals.following,
    related: SIGNAL_WEIGHTS.related * signals.related,
  };
  const base = shares.content + shares.neighbours + shares.following + shares.related;
  const score = base * (QUALITY_FLOOR + (1 - QUALITY_FLOOR) * clamp(quality01, 0, 1));
  const order = Object.entries(shares)
    .filter(([, share]) => share > 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const named = order.filter(([, share]) => share >= SOURCE_FROM);
  const sources = (named.length > 0 ? named : order.slice(0, 1)).map(
    ([name]) => name as Exclude<RecommendationSource, 'popular'>,
  );
  return { score, sources };
}

// ── Reasons ──────────────────────────────────────────────────────────────────

const FAMILY: Record<TasteType, 'theme' | 'people' | 'era' | 'kind'> = {
  kind: 'kind',
  genre: 'theme',
  format: 'theme',
  decade: 'era',
  director: 'people',
  creator: 'people',
  actor: 'people',
  artist: 'people',
};

/**
 * The traits that best explain a pick: the strongest of the themes (a genre or format), of the
 * people behind it and, only when nothing else matched, of its era, each judged by the type's
 * weight times how strongly it marks the person. The kind of thing is never a reason.
 */
export function leadingTraits(matches: readonly TraitMatch[], limit = 2): TraitMatch[] {
  const strength = (match: TraitMatch) => TYPE_WEIGHTS[match.type] * match.weight;
  const ranked = matches
    .filter((match) => match.weight > 0 && FAMILY[match.type] !== 'kind')
    .sort(
      (a, b) =>
        strength(b) - strength(a) ||
        TASTE_TYPES.indexOf(a.type) - TASTE_TYPES.indexOf(b.type) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const picked: TraitMatch[] = [];
  for (const family of ['theme', 'people', 'era'] as const) {
    if (picked.length >= limit) break;
    const best = ranked.find((match) => FAMILY[match.type] === family);
    // The era only explains a pick that nothing else does.
    if (best && (family !== 'era' || picked.length === 0)) picked.push(best);
  }
  return picked.sort((a, b) => strength(b) - strength(a));
}

// ── The list ─────────────────────────────────────────────────────────────────

/** How much a pick loses for each pick of the same person already in the list. */
export const REPEAT_PENALTY = 0.85;

/**
 * Chooses `limit` picks from a list sorted best first, letting a pick lose `REPEAT_PENALTY`
 * for each pick of its `group` (the director or artist behind it) already chosen, so one
 * person's five films do not fill a page while equally good work by others waits. Items with
 * no group are never penalised. Ties keep the incoming order. The picks come back in the order
 * they were chosen, each with the score it was chosen at (so sorting by score keeps the order:
 * a pick is only ever worth less as the list fills).
 */
export function diversify<T extends { score: number }>(
  items: readonly T[],
  limit: number,
  groupOf: (item: T) => string | null,
): T[] {
  const left = [...items];
  const chosen: T[] = [];
  const seen = new Map<string, number>();
  while (chosen.length < limit && left.length > 0) {
    let bestIndex = 0;
    let best = -Infinity;
    for (let index = 0; index < left.length; index += 1) {
      const item = left[index]!;
      const group = groupOf(item);
      const adjusted = item.score * REPEAT_PENALTY ** (group ? (seen.get(group) ?? 0) : 0);
      if (adjusted > best) {
        best = adjusted;
        bestIndex = index;
      }
    }
    const [pick] = left.splice(bestIndex, 1);
    chosen.push({ ...pick!, score: best });
    const group = groupOf(pick!);
    if (group) seen.set(group, (seen.get(group) ?? 0) + 1);
  }
  return chosen;
}
