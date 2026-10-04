import { TASTE_TYPES, type TasteType } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { buildTraits, type FeatureStat, type Trait } from '../taste/algorithm';
import {
  FOLLOWING_SCALE,
  MIN_SCORE,
  QUALITY_FLOOR,
  REPEAT_PENALTY,
  SIGNAL_WEIGHTS,
  contentFit,
  diversify,
  followingFit,
  leadingTraits,
  neighbourFit,
  opinion,
  quality,
  relatedFit,
  scorePick,
  workEvidence,
  type Signals,
  type WorkFeature,
} from './algorithm';

// ── A viewer built the way the real profiles are ─────────────────────────────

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

/** A person who watches mostly science fiction and thrillers, by Villeneuve, in the 2010s. */
const sciFiFan = (): Trait[] =>
  buildTraits(
    [
      stat('kind', 'film', 24, 20, 1700),
      stat('genre', 'sci-fi', 14, 12, 1100),
      stat('genre', 'thriller', 8, 6, 480),
      stat('genre', 'drama', 10, 8, 600),
      stat('genre', 'romance', 2, 1, 50),
      stat('decade', '2010', 12, 10, 850),
      stat('decade', '1980', 3, 2, 150),
      stat('director', 'villeneuve', 4, 4, 380),
      stat('director', 'nolan', 3, 3, 270),
      stat('actor', 'gosling', 3, 3, 250),
    ],
    { titles: 24, rated: 20, ratingSum: 1700 },
    () => 1,
  );

const weightsOf = (traits: readonly Trait[]) =>
  new Map(traits.map((t) => [`${t.type}|${t.id}`, t.weight] as const));
const typesOf = (traits: readonly Trait[]) => new Set(traits.map((t) => t.type));

const fit = (traits: readonly Trait[], features: WorkFeature[]) =>
  contentFit(workEvidence(features, weightsOf(traits)).byType, typesOf(traits));

const work = (parts: Partial<Record<TasteType, string[]>>): WorkFeature[] =>
  TASTE_TYPES.flatMap((type) => (parts[type] ?? []).map((id) => ({ type, id })));

// ── Quality ──────────────────────────────────────────────────────────────────

describe('quality', () => {
  it('is 0 at 40 and below, 1 at 100, and sits in the middle for a work nobody rated (70)', () => {
    expect(quality(40)).toBe(0);
    expect(quality(10)).toBe(0);
    expect(quality(100)).toBe(1);
    expect(quality(70)).toBeCloseTo(0.5, 10);
  });

  it('rises with the rating', () => {
    expect(quality(85)).toBeGreaterThan(quality(75));
    expect(quality(75)).toBeGreaterThan(quality(55));
  });
});

// ── Content ──────────────────────────────────────────────────────────────────

describe('workEvidence', () => {
  it("counts a work's features per type and adds up the person's weights of those they share", () => {
    const traits = sciFiFan();
    const { byType, matches } = workEvidence(
      work({ genre: ['sci-fi', 'mystery'], director: ['villeneuve'] }),
      weightsOf(traits),
    );
    expect(byType.genre).toEqual({
      n: 2,
      dot: traits.find((t) => t.type === 'genre' && t.id === 'sci-fi')!.weight,
    });
    expect(byType.director?.n).toBe(1);
    expect(matches.map((m) => `${m.type}|${m.id}`).sort()).toEqual([
      'director|villeneuve',
      'genre|sci-fi',
    ]);
  });

  it('counts a feature listed twice once', () => {
    const { byType } = workEvidence(work({ genre: ['sci-fi', 'sci-fi'] }), weightsOf(sciFiFan()));
    expect(byType.genre?.n).toBe(1);
  });

  it('has nothing for a work with no features', () => {
    expect(workEvidence([], weightsOf(sciFiFan()))).toEqual({ byType: {}, matches: [] });
  });
});

describe('contentFit', () => {
  const traits = sciFiFan();

  it('is high for a work that is what the person watches and low for one that is not', () => {
    const hit = fit(
      traits,
      work({
        kind: ['film'],
        genre: ['sci-fi', 'thriller'],
        decade: ['2010'],
        director: ['villeneuve'],
      }),
    );
    const miss = fit(
      traits,
      work({ kind: ['film'], genre: ['western'], decade: ['1960'], director: ['leone'] }),
    );
    expect(hit).toBeGreaterThan(0.5);
    expect(miss).toBeLessThan(0.15);
    expect(hit).toBeGreaterThan(miss * 4);
  });

  it('ranks a favourite director above the same genres without them', () => {
    const base = work({ kind: ['film'], genre: ['sci-fi'], decade: ['2010'] });
    expect(fit(traits, [...base, { type: 'director', id: 'villeneuve' }])).toBeGreaterThan(
      fit(traits, [...base, { type: 'director', id: 'someone' }]),
    );
  });

  it('counts a genre the person lacks against the work', () => {
    const pure = fit(traits, work({ kind: ['film'], genre: ['sci-fi'] }));
    const mixed = fit(traits, work({ kind: ['film'], genre: ['sci-fi', 'western', 'musical'] }));
    expect(pure).toBeGreaterThan(mixed);
  });

  it('does not mark a work down for a type it has nothing of (no credits imported yet)', () => {
    const withoutCredits = fit(traits, work({ kind: ['film'], genre: ['sci-fi', 'thriller'] }));
    const strangersCredited = fit(
      traits,
      work({
        kind: ['film'],
        genre: ['sci-fi', 'thriller'],
        director: ['x'],
        actor: ['a', 'b', 'c', 'd', 'e'],
      }),
    );
    expect(withoutCredits).toBeGreaterThan(strangersCredited);
    expect(withoutCredits).toBeGreaterThan(0.4);
  });

  it('ignores types the person has no traits of', () => {
    const onlyGenres = buildTraits(
      [stat('genre', 'sci-fi', 5)],
      { titles: 5, rated: 0, ratingSum: 0 },
      () => 1,
    );
    const value = contentFit(
      workEvidence(work({ genre: ['sci-fi'], director: ['x'] }), weightsOf(onlyGenres)).byType,
      typesOf(onlyGenres),
    );
    expect(value).toBeCloseTo(1, 10);
  });

  it('is zero without anything to compare and stays within 0 and 1', () => {
    expect(contentFit({}, typesOf(traits))).toBe(0);
    expect(contentFit({ genre: { n: 1, dot: 0 } }, new Set<TasteType>())).toBe(0);
    for (const type of TASTE_TYPES) {
      const value = contentFit({ [type]: { n: 1, dot: 5 } }, new Set(TASTE_TYPES));
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('never goes down when a feature the work had that the person lacks is swapped for one they have', () => {
    const base = work({ kind: ['film'], genre: ['western', 'thriller'], decade: ['2010'] });
    const better = work({ kind: ['film'], genre: ['sci-fi', 'thriller'], decade: ['2010'] });
    expect(fit(traits, better)).toBeGreaterThanOrEqual(fit(traits, base));
  });
});

// ── Neighbours ───────────────────────────────────────────────────────────────

describe('opinion', () => {
  it("is 1 for a like, 0 at the person's own mean and goes up and down with the rating", () => {
    expect(opinion(null, 70, true)).toBe(1);
    expect(opinion(70, 70, false)).toBe(0);
    expect(opinion(90, 70, false)).toBeGreaterThan(0);
    expect(opinion(40, 70, false)).toBeLessThan(0);
  });

  it("measures against the person's own mean: 80 from a generous rater is no praise", () => {
    expect(opinion(80, 90, false)).toBeLessThan(0);
    expect(opinion(80, 50, false)).toBe(1);
  });

  it('is bounded and 0 with nothing to go on', () => {
    expect(opinion(100, 10, false)).toBe(1);
    expect(opinion(10, 100, false)).toBe(-1);
    expect(opinion(null, 70, false)).toBe(0);
    expect(opinion(90, null, false)).toBeGreaterThan(0);
  });
});

describe('neighbourFit', () => {
  const like = (similarity: number) => ({ similarity, value: 1 });

  it('is 0 without opinions', () => {
    expect(neighbourFit([])).toBe(0);
  });

  it('is a hint from one person and nearly a verdict from many', () => {
    const one = neighbourFit([like(0.6)]);
    const three = neighbourFit([like(0.6), like(0.6), like(0.6)]);
    const ten = neighbourFit(Array.from({ length: 10 }, () => like(0.6)));
    expect(one).toBeGreaterThan(0.3);
    expect(one).toBeLessThan(0.5);
    expect(three).toBeGreaterThan(one);
    expect(ten).toBeGreaterThan(three);
    expect(ten).toBeLessThan(1);
  });

  it('counts people who are more alike more', () => {
    expect(neighbourFit([like(0.9)])).toBeGreaterThan(neighbourFit([like(0.3)]));
  });

  it('is negative when similar people disliked it, and weighed against the praise', () => {
    expect(neighbourFit([{ similarity: 0.7, value: -1 }])).toBeLessThan(0);
    const mixed = neighbourFit([like(0.7), { similarity: 0.7, value: -1 }]);
    expect(mixed).toBe(0);
    expect(neighbourFit([like(0.7), like(0.7), { similarity: 0.7, value: -1 }])).toBeGreaterThan(0);
  });

  it('does not depend on the order and stays between −1 and 1', () => {
    const list = [like(0.5), { similarity: 0.9, value: -0.4 }, like(0.2), like(1)];
    expect(neighbourFit(list)).toBeCloseTo(neighbourFit([...list].reverse()), 12);
    for (let n = 0; n < 40; n += 1) {
      const many = Array.from({ length: n }, () => ({ similarity: 1, value: 1 }));
      expect(neighbourFit(many)).toBeLessThan(1);
      expect(neighbourFit(many.map((o) => ({ ...o, value: -1 })))).toBeGreaterThan(-1);
    }
  });
});

describe('followingFit', () => {
  it('is 0 for nobody, rises with each person and never reaches 1', () => {
    expect(followingFit(0)).toBe(0);
    expect(followingFit(1)).toBeCloseTo(1 - Math.exp(-1 / FOLLOWING_SCALE), 10);
    expect(followingFit(2)).toBeGreaterThan(followingFit(1));
    expect(followingFit(50)).toBeLessThan(1);
  });
});

describe('relatedFit', () => {
  it('is strongest for a sequel to something rated 100 or liked, weaker for a looser relation', () => {
    expect(relatedFit('sequel_of', 100, false)).toBe(1);
    expect(relatedFit('sequel_of', null, true)).toBe(1);
    expect(relatedFit('related', 100, false)).toBeLessThan(relatedFit('sequel_of', 100, false));
    expect(relatedFit('remake_of', 100, false)).toBeLessThan(1);
  });

  it('needs the other work to have been loved', () => {
    expect(relatedFit('sequel_of', 70, false)).toBe(0);
    expect(relatedFit('sequel_of', 30, false)).toBe(0);
    expect(relatedFit('sequel_of', null, false)).toBe(0);
    expect(relatedFit('sequel_of', 90, false)).toBeGreaterThan(relatedFit('sequel_of', 80, false));
  });
});

// ── The score ────────────────────────────────────────────────────────────────

describe('scorePick', () => {
  const none: Signals = { content: 0, neighbours: 0, following: 0, related: 0 };

  it('shares the score between the signals so that all of them full is 1', () => {
    expect(Object.values(SIGNAL_WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    const full = scorePick({ content: 1, neighbours: 1, following: 1, related: 1 }, 1);
    expect(full.score).toBeCloseTo(1, 10);
  });

  it('is zero, with no sources, for a work nothing speaks for', () => {
    expect(scorePick(none, 1)).toEqual({ score: 0, sources: [] });
  });

  it('rises with every signal and never falls with one more reason', () => {
    const base = scorePick({ ...none, content: 0.5 }, 0.5).score;
    for (const key of ['content', 'neighbours', 'following', 'related'] as const) {
      const added: Signals =
        key === 'content' ? { ...none, content: 0.8 } : { ...none, content: 0.5, [key]: 0.3 };
      expect(scorePick(added, 0.5).score).toBeGreaterThanOrEqual(base);
    }
    expect(scorePick({ ...none, content: 0.7 }, 0.5).score).toBeGreaterThan(base);
  });

  it('is lowered by the dislike of similar people, and only by that', () => {
    const liked = scorePick({ ...none, content: 0.6 }, 0.5).score;
    const disliked = scorePick({ ...none, content: 0.6, neighbours: -0.5 }, 0.5).score;
    expect(disliked).toBeLessThan(liked);
  });

  it('puts the better rated of two equal fits first, and never drops below the floor share', () => {
    const signals: Signals = { ...none, content: 0.6 };
    expect(scorePick(signals, 0.9).score).toBeGreaterThan(scorePick(signals, 0.3).score);
    const worst = scorePick(signals, 0).score;
    expect(worst).toBeCloseTo(scorePick(signals, 1).score * QUALITY_FLOOR, 10);
    expect(scorePick(signals, 5).score).toBeCloseTo(scorePick(signals, 1).score, 10);
  });

  it('names the signals that carry the pick, strongest first, and always at least one', () => {
    const picked = scorePick({ content: 0.5, neighbours: 0.9, following: 0, related: 0.05 }, 0.5);
    expect(picked.sources).toEqual(['neighbours', 'content']);
    const faint = scorePick({ ...none, related: 0.1 }, 0.5);
    expect(faint.sources).toEqual(['related']);
  });

  it('does not pick a work that is a weak fit alone, and does pick a strong one', () => {
    expect(scorePick({ ...none, content: 0.16 }, 0.5).score).toBeLessThan(MIN_SCORE);
    expect(scorePick({ ...none, content: 0.5 }, 0.5).score).toBeGreaterThan(MIN_SCORE);
  });
});

// ── Personas ─────────────────────────────────────────────────────────────────

describe('a science-fiction fan', () => {
  const traits = sciFiFan();
  const pick = (features: WorkFeature[], acclaim = 75) =>
    scorePick(
      { content: fit(traits, features), neighbours: 0, following: 0, related: 0 },
      quality(acclaim),
    ).score;

  it('is offered, in this order: a Villeneuve science-fiction film, other science fiction, a thriller, then a western and a romance', () => {
    const villeneuve = pick(
      work({
        kind: ['film'],
        genre: ['sci-fi', 'drama'],
        decade: ['2010'],
        director: ['villeneuve'],
      }),
    );
    const scifi = pick(work({ kind: ['film'], genre: ['sci-fi'], decade: ['2010'] }));
    const thriller = pick(work({ kind: ['film'], genre: ['thriller'], decade: ['2000'] }));
    const western = pick(work({ kind: ['film'], genre: ['western'], decade: ['1960'] }));
    const romance = pick(work({ kind: ['film'], genre: ['romance'], decade: ['1990'] }));
    expect(villeneuve).toBeGreaterThan(scifi);
    expect(scifi).toBeGreaterThan(thriller);
    expect(thriller).toBeGreaterThan(western);
    expect(thriller).toBeGreaterThan(romance);
    expect(western).toBeLessThan(MIN_SCORE);
  });

  it('is not offered an album, whatever its rating', () => {
    expect(pick(work({ kind: ['album'], genre: ['jazz'], decade: ['1960'] }), 100)).toBeLessThan(
      MIN_SCORE,
    );
  });

  it('prefers a good fit that is rated well to the same fit that is rated badly, but a fit before a rating', () => {
    const features = work({ kind: ['film'], genre: ['sci-fi'], decade: ['2010'] });
    expect(pick(features, 90)).toBeGreaterThan(pick(features, 50));
    const strongFitBadRating = pick(
      work({
        kind: ['film'],
        genre: ['sci-fi', 'thriller'],
        decade: ['2010'],
        director: ['nolan'],
      }),
      45,
    );
    const weakFitGoodRating = pick(work({ kind: ['film'], genre: ['romance'] }), 100);
    expect(strongFitBadRating).toBeGreaterThan(weakFitGoodRating);
  });

  it("is told of a loved work's sequel by the neighbours and the people they follow even where taste is silent", () => {
    const silent = fit(traits, work({ kind: ['film'], genre: ['western'] }));
    const lifted = scorePick(
      {
        content: silent,
        neighbours: neighbourFit([
          { similarity: 0.7, value: 1 },
          { similarity: 0.5, value: 1 },
        ]),
        following: followingFit(2),
        related: relatedFit('sequel_of', 100, false),
      },
      quality(80),
    );
    expect(lifted.score).toBeGreaterThan(0.3);
    expect(lifted.sources).toEqual(expect.arrayContaining(['neighbours', 'following', 'related']));
  });
});

// ── Reasons ──────────────────────────────────────────────────────────────────

describe('leadingTraits', () => {
  const match = (type: TasteType, id: string, weight: number) => ({ type, id, weight });

  it('names the strongest theme and the strongest of the people behind a work', () => {
    const lead = leadingTraits([
      match('genre', 'a', 0.3),
      match('genre', 'b', 0.6),
      match('director', 'd', 0.5),
      match('actor', 'x', 0.9),
      match('decade', '2010', 0.9),
      match('kind', 'film', 1),
    ]);
    expect(lead.map((m) => `${m.type}|${m.id}`)).toEqual(['genre|b', 'director|d']);
  });

  it('weighs a type by how much it counts: a director a little weaker than a genre can still lead', () => {
    const lead = leadingTraits([match('genre', 'a', 0.3), match('director', 'd', 0.9)]);
    expect(lead[0]?.type).toBe('director');
  });

  it('uses the era only when nothing else matched, and never the kind of thing', () => {
    expect(leadingTraits([match('decade', '2010', 0.8), match('kind', 'film', 1)])).toEqual([
      match('decade', '2010', 0.8),
    ]);
    expect(
      leadingTraits([match('genre', 'a', 0.2), match('decade', '2010', 0.8)]).map((m) => m.type),
    ).toEqual(['genre']);
    expect(leadingTraits([match('kind', 'film', 1)])).toEqual([]);
    expect(leadingTraits([])).toEqual([]);
  });

  it('does not depend on the order it is given and respects the limit', () => {
    const list = [match('genre', 'a', 0.5), match('genre', 'b', 0.5), match('director', 'd', 0.5)];
    expect(leadingTraits(list)).toEqual(leadingTraits([...list].reverse()));
    expect(leadingTraits(list, 1)).toHaveLength(1);
  });
});

// ── The list ─────────────────────────────────────────────────────────────────

describe('diversify', () => {
  type Item = { id: string; score: number; group: string | null };
  const item = (id: string, score: number, group: string | null = null): Item => ({
    id,
    score,
    group,
  });
  const ids = (list: Item[]) => list.map((i) => i.id);
  const groupOf = (i: Item) => i.group;

  it('keeps the order when nobody shares a group, and stops at the limit', () => {
    const list = [item('a', 0.9), item('b', 0.8), item('c', 0.7), item('d', 0.6)];
    expect(ids(diversify(list, 3, groupOf))).toEqual(['a', 'b', 'c']);
    expect(ids(diversify(list, 10, groupOf))).toEqual(['a', 'b', 'c', 'd']);
    expect(diversify([], 5, groupOf)).toEqual([]);
  });

  it("lets someone else in when one person's films would fill the page", () => {
    const list = [
      item('n1', 0.9, 'nolan'),
      item('n2', 0.88, 'nolan'),
      item('n3', 0.86, 'nolan'),
      item('o1', 0.8, 'other'),
      item('n4', 0.7, 'nolan'),
    ];
    const chosen = ids(diversify(list, 5, groupOf));
    expect(chosen.indexOf('o1')).toBeLessThan(chosen.indexOf('n3'));
    expect(chosen).toHaveLength(5);
  });

  it('only demotes: a lone best pick stays first and nothing is dropped or invented', () => {
    const list = [item('a', 0.9, 'g'), item('b', 0.85, 'g'), item('c', 0.3)];
    const chosen = diversify(list, 3, groupOf);
    expect(chosen[0]!.id).toBe('a');
    expect(ids(chosen).sort()).toEqual(['a', 'b', 'c']);
  });

  it('demotes by a fixed share per repeat', () => {
    // b is as good as a, so after a it is worth REPEAT_PENALTY of itself: c just below that stays behind it, just above passes it.
    const behind = [item('a', 1, 'g'), item('b', 1, 'g'), item('c', REPEAT_PENALTY - 0.01)];
    expect(ids(diversify(behind, 3, groupOf))).toEqual(['a', 'b', 'c']);
    const ahead = [item('a', 1, 'g'), item('b', 1, 'g'), item('c', REPEAT_PENALTY + 0.01)];
    expect(ids(diversify(ahead, 3, groupOf))).toEqual(['a', 'c', 'b']);
  });

  it('returns each pick at the score it was chosen at, which never goes up as the list fills', () => {
    const list = [item('a', 1, 'g'), item('b', 0.9, 'g'), item('c', 0.8, 'g'), item('d', 0.5)];
    const chosen = diversify(list, 4, groupOf);
    expect(chosen[0]!.score).toBe(1);
    for (let n = 1; n < chosen.length; n += 1) {
      expect(chosen[n]!.score).toBeLessThanOrEqual(chosen[n - 1]!.score);
    }
    expect(chosen.find((c) => c.id === 'b')!.score).toBeCloseTo(0.9 * REPEAT_PENALTY, 10);
    expect(chosen.find((c) => c.id === 'c')!.score).toBeCloseTo(0.8 * REPEAT_PENALTY ** 2, 10);
  });

  it('keeps incoming order for ties', () => {
    const list = [item('a', 0.5), item('b', 0.5), item('c', 0.5)];
    expect(ids(diversify(list, 3, groupOf))).toEqual(['a', 'b', 'c']);
  });
});
