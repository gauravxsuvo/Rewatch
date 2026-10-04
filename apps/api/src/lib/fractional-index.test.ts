import { describe, expect, it } from 'vitest';
import { evenKeys, keyBetween, MAX_KEY_LENGTH } from './fractional-index';

/** Deterministic PRNG so failures reproduce. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

const valid = (key: string) => /^[0-9A-Za-z]+$/.test(key) && !key.endsWith('0');
const isSorted = (keys: string[]) => keys.every((key, i) => i === 0 || keys[i - 1]! < key);

describe('keyBetween', () => {
  it('starts a collection', () => {
    expect(valid(keyBetween(null, null))).toBe(true);
  });

  it('goes before the first and after the last item', () => {
    const middle = keyBetween(null, null);
    expect(keyBetween(null, middle) < middle).toBe(true);
    expect(keyBetween(middle, null) > middle).toBe(true);
  });

  it('finds room between adjacent-looking keys', () => {
    expect(keyBetween('1', '2') > '1').toBe(true);
    expect(keyBetween('1', '2') < '2').toBe(true);
    expect(keyBetween('1V', '2') > '1V').toBe(true);
    expect(keyBetween('1', '1V') < '1V').toBe(true);
    expect(keyBetween('Vz', null) > 'Vz').toBe(true);
    expect(keyBetween(null, '1') < '1').toBe(true);
  });

  it('rejects keys that are invalid or out of order', () => {
    expect(() => keyBetween('b', 'a')).toThrow();
    expect(() => keyBetween('a', 'a')).toThrow();
    expect(() => keyBetween('a0', null)).toThrow();
    expect(() => keyBetween('a-b', null)).toThrow();
  });

  it('keeps a long run of random insertions strictly ordered', () => {
    const next = random(7);
    const keys: string[] = [];
    for (let i = 0; i < 3000; i += 1) {
      // Insert at a random gap, including both ends.
      const gap = Math.floor(next() * (keys.length + 1));
      const key = keyBetween(keys[gap - 1] ?? null, keys[gap] ?? null);
      expect(valid(key)).toBe(true);
      keys.splice(gap, 0, key);
    }
    expect(isSorted(keys)).toBe(true);
  });

  it('grows slowly when appending or prepending, the common cases', () => {
    for (const end of ['front', 'back'] as const) {
      const keys = [keyBetween(null, null)];
      for (let i = 0; i < 2000; i += 1) {
        const gap = end === 'front' ? 0 : keys.length;
        keys.splice(gap, 0, keyBetween(keys[gap - 1] ?? null, keys[gap] ?? null));
      }
      expect(isSorted(keys)).toBe(true);
      expect(keys.every(valid)).toBe(true);
      // One digit per ~60 inserts: a full backlog stays far below the renumbering length.
      expect(Math.max(...keys.map((key) => key.length))).toBeLessThan(MAX_KEY_LENGTH);
    }
  });

  it('stays ordered when always inserting into the same gap (keys get long; callers renumber)', () => {
    const keys = [keyBetween(null, null), keyBetween(keyBetween(null, null), null)];
    for (let i = 0; i < 500; i += 1) {
      keys.splice(1, 0, keyBetween(keys[0]!, keys[1]!));
    }
    expect(isSorted(keys)).toBe(true);
    expect(keys.every(valid)).toBe(true);
  });
});

describe('evenKeys', () => {
  it('returns nothing for nothing', () => {
    expect(evenKeys(0)).toEqual([]);
  });

  it.each([1, 2, 7, 61, 62, 63, 500, 2000])('numbers %i items in order, with room between', (n) => {
    const keys = evenKeys(n);
    expect(keys).toHaveLength(n);
    expect(keys.every(valid)).toBe(true);
    expect(isSorted(keys)).toBe(true);
    expect(Math.max(...keys.map((key) => key.length))).toBeLessThanOrEqual(4);
    // Room remains in every gap, and at both ends.
    for (let i = 0; i <= n; i += 1) {
      const key = keyBetween(keys[i - 1] ?? null, keys[i] ?? null);
      expect(key > (keys[i - 1] ?? '')).toBe(true);
      if (keys[i] !== undefined) expect(key < keys[i]!).toBe(true);
    }
  });

  it('is shorter than the length at which collections get renumbered', () => {
    expect(evenKeys(2000).every((key) => key.length < MAX_KEY_LENGTH)).toBe(true);
  });
});
