import { TASTE_TRAIT_LIMITS, type TasteType } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  createWorld,
  dna,
  evidenceBetween,
  person,
  type Work,
  type World,
} from '../../../test/support/taste-world';
import {
  affinity,
  buildTraits,
  compareTraits,
  featureSimilarity,
  idf,
  loveOverlap,
  ratingAgreement,
  scoreMatch,
  strengthOf,
  type FeatureStat,
  type MatchEvidence,
  type Totals,
} from './algorithm';

const stat = (
  type: TasteType,
  id: string,
  works: number,
  rated = 0,
  ratingSum = 0,
): FeatureStat => ({
  type,
  id,
  works,
  rated,
  ratingSum,
});

const totals = (titles: number, rated = 0, ratingSum = 0): Totals => ({ titles, rated, ratingSum });
const flat = () => 1;

describe('idf', () => {
  it('is 1 for what everybody has and grows as fewer people have it', () => {
    expect(idf(100, 100)).toBeCloseTo(1, 10);
    expect(idf(100, 10)).toBeGreaterThan(idf(100, 50));
    expect(idf(100, 1)).toBeGreaterThan(idf(100, 10));
  });

  it('never goes below 1, even if the counts disagree', () => {
    expect(idf(5, 50)).toBe(1);
    expect(idf(0, 0)).toBe(1);
  });
});

describe('affinity', () => {
  it('is neutral without ratings and moves with how far above or below their own mean they rate', () => {
    expect(affinity({ rated: 0, ratingSum: 0 }, 70)).toBe(1);
    expect(affinity({ rated: 4, ratingSum: 360 }, null)).toBe(1);
    expect(affinity({ rated: 4, ratingSum: 360 }, 70)).toBeGreaterThan(1);
    expect(affinity({ rated: 4, ratingSum: 160 }, 70)).toBeLessThan(1);
    expect(affinity({ rated: 4, ratingSum: 280 }, 70)).toBeCloseTo(1, 10);
  });

  it('is damped on few ratings and bounded', () => {
    const one = affinity({ rated: 1, ratingSum: 100 }, 50);
    const many = affinity({ rated: 30, ratingSum: 3000 }, 50);
    expect(one).toBeGreaterThan(1);
    expect(many).toBeGreaterThan(one);
    expect(many).toBeLessThanOrEqual(1.5);
    expect(affinity({ rated: 30, ratingSum: 300 }, 90)).toBeGreaterThanOrEqual(0.5);
  });
});

describe('buildTraits', () => {
  it('scales each type to unit length', () => {
    const traits = buildTraits(
      [
        stat('genre', 'drama', 9),
        stat('genre', 'comedy', 4),
        stat('genre', 'horror', 1),
        stat('decade', '1990', 5),
        stat('decade', '2010', 5),
      ],
      totals(14),
      flat,
    );
    for (const type of ['genre', 'decade'] as const) {
      const length = Math.sqrt(
        traits.filter((t) => t.type === type).reduce((sum, t) => sum + t.weight ** 2, 0),
      );
      expect(length).toBeCloseTo(1, 10);
    }
    const genres = traits.filter((t) => t.type === 'genre');
    expect(genres.map((t) => t.id)).toEqual(['drama', 'comedy', 'horror']);
  });

  it('counts people only from two titles', () => {
    const traits = buildTraits(
      [stat('director', 'once', 1), stat('director', 'twice', 2), stat('genre', 'noir', 1)],
      totals(5),
      flat,
    );
    expect(traits.filter((t) => t.type === 'director').map((t) => t.id)).toEqual(['twice']);
    expect(traits.some((t) => t.type === 'genre')).toBe(true);
  });

  it('weights a rare trait above a common one with the same titles', () => {
    const traits = buildTraits(
      [stat('genre', 'drama', 6), stat('genre', 'giallo', 6)],
      totals(12),
      (_type, id) => (id === 'giallo' ? 3 : 1),
    );
    const weight = (id: string) => traits.find((t) => t.id === id)!.weight;
    expect(weight('giallo')).toBeGreaterThan(weight('drama'));
  });

  it('rates a trait they score above their own mean higher than one they score below it', () => {
    const traits = buildTraits(
      [stat('genre', 'loved', 5, 5, 450), stat('genre', 'meh', 5, 5, 250)],
      totals(10, 10, 700),
      flat,
    );
    const weight = (id: string) => traits.find((t) => t.id === id)!.weight;
    expect(weight('loved')).toBeGreaterThan(weight('meh'));
  });

  it('keeps only the strongest of each type, up to the limit', () => {
    const many = Array.from({ length: 80 }, (_, index) =>
      stat('actor', `a${index}`, 2 + (index % 7)),
    );
    const traits = buildTraits(many, totals(200), flat);
    expect(traits.filter((t) => t.type === 'actor')).toHaveLength(TASTE_TRAIT_LIMITS.actor);
    const kept = new Set(traits.map((t) => t.id));
    const droppedBest = Math.max(...many.filter((s) => !kept.has(s.id)).map((s) => s.works));
    const keptWorst = Math.min(...many.filter((s) => kept.has(s.id)).map((s) => s.works));
    expect(keptWorst).toBeGreaterThanOrEqual(droppedBest);
  });

  it('does not depend on the order the rows arrive in', () => {
    const rows = [
      stat('genre', 'a', 3),
      stat('genre', 'b', 3),
      stat('genre', 'c', 3),
      stat('format', 'x', 2),
    ];
    const forward = buildTraits(rows, totals(9), flat);
    const backward = buildTraits([...rows].reverse(), totals(9), flat);
    expect(backward).toEqual(forward);
  });

  it('has nothing to say about nothing', () => {
    expect(buildTraits([], totals(0), flat)).toEqual([]);
    expect(buildTraits([stat('genre', 'x', 0)], totals(0), flat)).toEqual([]);
  });
});

describe('strengthOf', () => {
  it('reads 100 for the strongest and at least 1 for anything', () => {
    expect(strengthOf(0.8, 0.8)).toBe(100);
    expect(strengthOf(0.4, 0.8)).toBe(50);
    expect(strengthOf(0.0001, 0.8)).toBe(1);
    expect(strengthOf(0, 0)).toBe(1);
  });
});

// ── the pieces of a match ────────────────────────────────────────────────────

const set = (...types: TasteType[]) => new Set(types);

describe('featureSimilarity', () => {
  it('is the weighted mean of the cosines of the types both have', () => {
    expect(
      featureSimilarity({
        dots: { genre: 1, director: 0 },
        typesA: set('genre', 'director'),
        typesB: set('genre', 'director'),
      }),
    ).toBeCloseTo(3 / 5, 10);
  });

  it('skips a type only one of them has, and is null with nothing in common', () => {
    expect(
      featureSimilarity({
        dots: { genre: 0.5 },
        typesA: set('genre', 'artist'),
        typesB: set('genre'),
      }),
    ).toBeCloseTo(0.5, 10);
    expect(
      featureSimilarity({ dots: {}, typesA: set('director'), typesB: set('artist') }),
    ).toBeNull();
  });

  it('keeps a type both have at zero when they share none of it', () => {
    expect(
      featureSimilarity({
        dots: { genre: 1 },
        typesA: set('genre', 'director'),
        typesB: set('genre', 'director'),
      }),
    ).toBeLessThan(1);
  });
});

describe('ratingAgreement', () => {
  it('needs three titles and some variation on both sides', () => {
    expect(ratingAgreement({ n: 2, xy: 10, xx: 10, yy: 10 })).toBeNull();
    expect(ratingAgreement({ n: 5, xy: 0, xx: 0, yy: 10 })).toBeNull();
    expect(ratingAgreement({ n: 5, xy: 0, xx: 10, yy: 0 })).toBeNull();
  });

  it('is the mean-centred cosine, from opposite to identical', () => {
    expect(ratingAgreement({ n: 5, xy: 100, xx: 100, yy: 100 })).toBeCloseTo(1, 10);
    expect(ratingAgreement({ n: 5, xy: -100, xx: 100, yy: 100 })).toBeCloseTo(-1, 10);
    expect(ratingAgreement({ n: 5, xy: 0, xx: 100, yy: 100 })).toBe(0);
    expect(ratingAgreement({ n: 5, xy: 50, xx: 100, yy: 100 })).toBeCloseTo(0.5, 10);
  });
});

describe('loveOverlap', () => {
  const loves = (partial: Partial<MatchEvidence['loves']>): MatchEvidence['loves'] => ({
    weightA: 4,
    weightB: 4,
    weightBoth: 0,
    countA: 4,
    countB: 4,
    countBoth: 0,
    ...partial,
  });

  it('is 1 for the same favourites, 0 for none in common and null if one loves nothing', () => {
    expect(loveOverlap(loves({ weightBoth: 4, countBoth: 4 }))).toBeCloseTo(1, 10);
    expect(loveOverlap(loves({}))).toBe(0);
    expect(loveOverlap(loves({ countA: 0, weightA: 0 }))).toBeNull();
    expect(loveOverlap(loves({ countB: 0, weightB: 0 }))).toBeNull();
  });

  it('is capped at 1 even if the weights were measured at slightly different times', () => {
    expect(loveOverlap(loves({ weightBoth: 5, countBoth: 4 }))).toBe(1);
  });

  it('counts a shared rare favourite for more', () => {
    const rare = loveOverlap(loves({ weightA: 6, weightB: 6, weightBoth: 3, countBoth: 1 }))!;
    const common = loveOverlap(loves({ weightA: 6, weightB: 6, weightBoth: 1, countBoth: 1 }))!;
    expect(rare).toBeGreaterThan(common);
  });
});

describe('scoreMatch', () => {
  const evidence = (overrides: Partial<MatchEvidence> = {}): MatchEvidence => ({
    titlesA: 40,
    titlesB: 40,
    features: {
      dots: { genre: 1, director: 1 },
      typesA: set('genre', 'director'),
      typesB: set('genre', 'director'),
    },
    ratings: { n: 30, xy: 300, xx: 300, yy: 300 },
    loves: { weightA: 20, weightB: 20, weightBoth: 20, countA: 12, countB: 12, countBoth: 12 },
    ...overrides,
  });

  it('gives identical people with plenty of evidence a perfect score', () => {
    const result = scoreMatch(evidence());
    expect(result.score).toBeGreaterThanOrEqual(98);
    expect(result.confidence).toBeGreaterThan(0.95);
  });

  it('gives people with nothing in common nothing', () => {
    const result = scoreMatch(
      evidence({
        features: { dots: {}, typesA: set('genre'), typesB: set('genre') },
        ratings: { n: 30, xy: 0, xx: 300, yy: 300 },
        loves: { weightA: 20, weightB: 20, weightBoth: 0, countA: 12, countB: 12, countBoth: 0 },
      }),
    );
    expect(result.score).toBe(0);
  });

  it('is symmetric: swapping the two people changes nothing', () => {
    const base = evidence({
      titlesA: 12,
      titlesB: 90,
      features: {
        dots: { genre: 0.6, artist: 0.2 },
        typesA: set('genre', 'artist'),
        typesB: set('genre', 'artist', 'actor'),
      },
      ratings: { n: 7, xy: 120, xx: 400, yy: 200 },
      loves: { weightA: 9, weightB: 31, weightBoth: 4, countA: 5, countB: 18, countBoth: 2 },
    });
    const swapped: MatchEvidence = {
      titlesA: base.titlesB,
      titlesB: base.titlesA,
      features: {
        dots: base.features.dots,
        typesA: base.features.typesB,
        typesB: base.features.typesA,
      },
      ratings: { n: base.ratings.n, xy: base.ratings.xy, xx: base.ratings.yy, yy: base.ratings.xx },
      loves: {
        weightA: base.loves.weightB,
        weightB: base.loves.weightA,
        weightBoth: base.loves.weightBoth,
        countA: base.loves.countB,
        countB: base.loves.countA,
        countBoth: base.loves.countBoth,
      },
    };
    expect(scoreMatch(swapped)).toEqual(scoreMatch(base));
  });

  it('stays between 0 and 100 whatever the numbers', () => {
    for (const xy of [-1e6, -50, 0, 50, 1e6]) {
      for (const weightBoth of [0, 5, 1e6]) {
        const { score, confidence } = scoreMatch(
          evidence({
            ratings: { n: 12, xy, xx: 100, yy: 100 },
            loves: { weightA: 5, weightB: 5, weightBoth, countA: 3, countB: 3, countBoth: 3 },
          }),
        );
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
        expect(confidence).toBeGreaterThanOrEqual(0);
        expect(confidence).toBeLessThanOrEqual(1);
      }
    }
  });

  it('cannot give three shared ratings a perfect score', () => {
    const few = scoreMatch(
      evidence({
        titlesA: 3,
        titlesB: 3,
        ratings: { n: 3, xy: 300, xx: 300, yy: 300 },
        loves: { weightA: 3, weightB: 3, weightBoth: 3, countA: 3, countB: 3, countBoth: 3 },
      }),
    );
    const many = scoreMatch(evidence());
    expect(few.score).toBeLessThan(60);
    expect(few.score).toBeLessThan(many.score);
    expect(few.confidence).toBeLessThan(0.7);
  });

  it('rises with every further title the two have in common', () => {
    const scores = [1, 2, 4, 8, 16].map(
      (shared) =>
        scoreMatch(
          evidence({
            titlesA: 20,
            titlesB: 20,
            ratings: { n: shared, xy: 100 * shared, xx: 100 * shared, yy: 100 * shared },
            loves: {
              weightA: 20,
              weightB: 20,
              weightBoth: shared,
              countA: 10,
              countB: 10,
              countBoth: Math.min(shared, 10),
            },
          }),
        ).score,
    );
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
    expect(scores[scores.length - 1]).toBeGreaterThan(scores[0]!);
  });

  it('lowers the score when what both rated is rated oppositely, but not below zero', () => {
    const agree = scoreMatch(evidence({ ratings: { n: 20, xy: 100, xx: 100, yy: 100 } })).score;
    const none = scoreMatch(evidence({ ratings: { n: 20, xy: 0, xx: 100, yy: 100 } })).score;
    const opposite = scoreMatch(evidence({ ratings: { n: 20, xy: -100, xx: 100, yy: 100 } })).score;
    expect(agree).toBeGreaterThan(none);
    expect(none).toBeGreaterThan(opposite);
    expect(opposite).toBeGreaterThanOrEqual(0);
  });

  it('reads only what there is evidence of: parts without it are null and earn nothing', () => {
    const result = scoreMatch(
      evidence({
        ratings: { n: 0, xy: 0, xx: 0, yy: 0 },
        loves: { weightA: 0, weightB: 0, weightBoth: 0, countA: 0, countB: 0, countBoth: 0 },
      }),
    );
    expect(result.parts.ratings).toEqual({ value: null, confidence: 0 });
    expect(result.parts.loves).toEqual({ value: null, confidence: 0 });
    expect(result.parts.features.value).toBe(1);
    expect(result.score).toBeLessThanOrEqual(40);
  });
});

// ── explanations ─────────────────────────────────────────────────────────────

describe('compareTraits', () => {
  const traits = (...rows: Array<[TasteType, string, number]>): ReturnType<typeof buildTraits> =>
    rows.map(([type, id, weight]) => ({ type, id, weight, works: 3, rated: 0, ratingSum: 0 }));

  it('names what both lean towards, and what marks one of them and not the other', () => {
    const a = traits(
      ['genre', 'scifi', 0.8],
      ['genre', 'noir', 0.5],
      ['genre', 'horror', 0.1],
      ['director', 'villeneuve', 0.9],
      ['kind', 'film', 1],
    );
    const b = traits(
      ['genre', 'scifi', 0.7],
      ['genre', 'horror', 0.9],
      ['genre', 'noir', 0.05],
      ['director', 'aster', 0.8],
      ['kind', 'film', 1],
    );
    const result = compareTraits(a, b, { shared: 5, only: 5 });
    expect(result.shared.map((entry) => entry.trait.id)).toEqual(['scifi']);
    expect(result.onlyA.map((entry) => entry.trait.id).sort()).toEqual(['noir', 'villeneuve']);
    expect(result.onlyB.map((entry) => entry.trait.id).sort()).toEqual(['aster', 'horror']);
  });

  it('leaves out the kind of thing watched and honours the limits', () => {
    const a = traits(
      ['kind', 'film', 1],
      ['genre', 'a', 1],
      ['genre', 'b', 0.9],
      ['genre', 'c', 0.8],
    );
    const result = compareTraits(a, a, { shared: 2, only: 1 });
    expect(result.shared).toHaveLength(2);
    expect(result.shared.every((entry) => entry.trait.type !== 'kind')).toBe(true);
  });
});

// ── personas ─────────────────────────────────────────────────────────────────

/**
 * A small world: sci-fi, horror, romance and drama films, jazz and hip-hop albums, and a
 * crowd of people who watch ordinary things, so that "everybody has watched drama" is true.
 * Each persona is a person a human would describe in a sentence; the scores must agree.
 */
function personasWorld(): World {
  const works: Work[] = [];
  const add = (prefix: string, count: number, make: (index: number) => Omit<Work, 'id'>) => {
    for (let index = 1; index <= count; index += 1)
      works.push({ id: `${prefix}${index}`, ...make(index) });
  };
  const directors = ['Villeneuve', 'Nolan', 'Kubrick', 'Scott'];
  add('s', 20, (i) => ({
    category: 'film',
    genres: ['sci-fi', i % 2 ? 'drama' : 'thriller'],
    decade: i > 14 ? 1970 : i > 8 ? 2000 : 2010,
    director: directors[(i - 1) % 4],
  }));
  add('h', 12, (i) => ({
    category: 'film',
    genres: ['horror', 'thriller'],
    decade: i % 2 ? 1980 : 2010,
    director: ['Aster', 'Peele', 'Carpenter'][(i - 1) % 3],
  }));
  add('r', 10, (i) => ({
    category: 'film',
    genres: ['romance', 'comedy'],
    decade: 1990,
    director: ['Ephron', 'Curtis'][(i - 1) % 2],
  }));
  add('d', 30, (i) => ({
    category: 'film',
    genres: ['drama'],
    decade: [1990, 2000, 2010][i % 3]!,
    director: `Dir${i % 10}`,
  }));
  add('j', 8, (i) => ({
    category: 'album',
    genres: ['jazz'],
    decade: 1960,
    artist: i % 2 ? 'Davis' : 'Coltrane',
  }));
  add('x', 8, (i) => ({
    category: 'album',
    genres: ['hip-hop'],
    decade: 2010,
    artist: i % 2 ? 'Kendrick' : 'Outkast',
  }));
  const world = createWorld(works);

  const sci = (from: number, to: number, rate: (index: number) => number) =>
    Object.fromEntries(
      Array.from({ length: to - from + 1 }, (_, k) => [`s${from + k}`, rate(from + k)]),
    );
  const loveSci = (index: number) =>
    [100, 90, 100, 90, 80, 100, 90, 80, 90, 100][(index - 1) % 10]!;

  person(world, 'ada', { ...sci(1, 10, loveSci), d1: 60, d2: 50 });
  person(world, 'twin', { ...sci(1, 10, loveSci), d1: 60, d2: 50 });
  person(world, 'near', {
    ...sci(1, 8, (i) => Math.max(10, Math.min(100, loveSci(i) + (i % 2 ? -10 : 10)))),
    d1: 60,
    s9: 'watched',
  });
  person(world, 'cousin', sci(11, 20, loveSci));
  person(world, 'opposite', { ...sci(1, 10, (i) => 110 - loveSci(i)), d1: 80, d2: 80 });
  person(world, 'horror', {
    ...Object.fromEntries(
      Array.from({ length: 12 }, (_, k) => [`h${k + 1}`, [90, 100, 80][k % 3]!]),
    ),
    r1: 70,
    r2: 60,
  });
  person(world, 'jazz', Object.fromEntries(Array.from({ length: 8 }, (_, k) => [`j${k + 1}`, 90])));
  person(world, 'cold', { s1: 100, s2: 100 });
  person(world, 'three', { s1: 100, s2: 90, s3: 100 });
  person(
    world,
    'flat',
    Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`s${k + 1}`, 80])),
  );
  // The crowd: ordinary films, rated variously.
  for (let k = 0; k < 14; k += 1) {
    person(world, `crowd${k}`, {
      ...Object.fromEntries(
        Array.from({ length: 12 }, (_, m) => [
          `d${((k * 3 + m) % 30) + 1}`,
          40 + ((k + m) % 5) * 12,
        ]),
      ),
      ...(k % 3 === 0 ? { r1: 70, r2: 80 } : {}),
    });
  }
  return world;
}

describe('personas', () => {
  const world = personasWorld();
  const score = (a: string, b: string) => scoreMatch(evidenceBetween(world, a, b));

  it('puts twins, near twins, genre cousins and strangers in that order', () => {
    const twin = score('ada', 'twin').score;
    const near = score('ada', 'near').score;
    const cousin = score('ada', 'cousin').score;
    const horror = score('ada', 'horror').score;
    const jazz = score('ada', 'jazz').score;
    expect(twin).toBeGreaterThanOrEqual(85);
    expect(near).toBeGreaterThanOrEqual(55);
    expect(near).toBeLessThan(twin);
    expect(cousin).toBeGreaterThanOrEqual(20);
    expect(cousin).toBeLessThan(near);
    expect(horror).toBeLessThan(cousin);
    expect(jazz).toBeLessThanOrEqual(5);
  });

  it('scores someone who rates the same films the other way round as nothing like them', () => {
    const opposite = score('ada', 'opposite');
    expect(opposite.score).toBeLessThanOrEqual(15);
    expect(opposite.parts.ratings.value).toBeLessThan(0);
    expect(opposite.score).toBeLessThan(score('ada', 'cousin').score);
  });

  it('keeps people with a couple of titles from matching strongly', () => {
    expect(score('ada', 'cold').score).toBeLessThan(25);
    expect(score('ada', 'three').score).toBeLessThan(40);
    expect(score('ada', 'three').score).toBeLessThan(score('ada', 'near').score);
  });

  it('says nothing about ratings when one of them rated everything the same', () => {
    expect(score('ada', 'flat').parts.ratings.value).toBeNull();
    expect(score('ada', 'flat').score).toBeGreaterThan(0);
  });

  it('is symmetric on real traits and every pair stays within 0 to 100', () => {
    const names = [...world.people.keys()];
    for (const a of names) {
      for (const b of names) {
        if (a >= b) continue;
        const forward = score(a, b);
        const backward = score(b, a);
        expect(forward.score).toBe(backward.score);
        expect(forward.score).toBeGreaterThanOrEqual(0);
        expect(forward.score).toBeLessThanOrEqual(100);
      }
    }
  });

  it('gives a match with oneself no more than the maximum', () => {
    expect(score('ada', 'ada').score).toBeLessThanOrEqual(100);
    expect(score('ada', 'ada').score).toBeGreaterThanOrEqual(85);
  });

  it('makes a rare shared favourite count for more than a popular one', () => {
    const rare = createWorld([
      { id: 'a', category: 'film', genres: ['x'], decade: 2000 },
      { id: 'b', category: 'film', genres: ['x'], decade: 2000 },
      { id: 'c', category: 'film', genres: ['x'], decade: 2000 },
    ]);
    // 'a' is loved by everyone, 'b' only by the two we compare.
    person(rare, 'p', { a: 100, b: 100, c: 'watched' });
    person(rare, 'q', { a: 100, b: 100, c: 'watched' });
    person(rare, 'r', { a: 100, c: 'watched' });
    person(rare, 's', { a: 100, c: 'watched' });
    person(rare, 't', { a: 100, c: 'watched' });
    const pq = evidenceBetween(rare, 'p', 'q').loves;
    const pr = evidenceBetween(rare, 'p', 'r').loves;
    expect(loveOverlap(pq)!).toBeGreaterThan(loveOverlap(pr)!);
  });

  it('has traits for every persona and the strongest sci-fi trait leads Ada', () => {
    const traits = dna(world).get('ada')!;
    const genres = traits.filter((t) => t.type === 'genre');
    expect(genres[0]!.id).toBe('sci-fi');
    expect(traits.some((t) => t.type === 'director' && t.id === 'Villeneuve')).toBe(true);
  });
});
