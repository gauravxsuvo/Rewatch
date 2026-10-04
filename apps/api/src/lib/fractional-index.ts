/**
 * Fractional-index keys for user-ordered collections (ADR-016).
 *
 * A key is the fractional part of a base-62 number ("V" = 0.V…), written with
 * the digits in ASCII order, so comparing keys bytewise (`COLLATE "C"`) orders
 * items. Inserting between two neighbours needs one new key and nothing else is
 * renumbered. Keys never end in the zero digit (that would make two strings
 * for one number and leave no room before it).
 */

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;
const ZERO = DIGITS[0]!;

/** Keys longer than this are renumbered (see `evenKeys`); the column allows 64. */
export const MAX_KEY_LENGTH = 40;

const KEY_PATTERN = /^[0-9A-Za-z]*$/;

function assertKey(key: string): void {
  if (!KEY_PATTERN.test(key) || key.endsWith(ZERO)) throw new Error(`Invalid order key: ${key}`);
}

const digitOf = (char: string | undefined) => (char === undefined ? 0 : DIGITS.indexOf(char));

/**
 * A key strictly between `a` and `b` (`a` may be '' for the start, `b` null for the end).
 * Looks only at the first digit where they differ; when those digits are
 * adjacent it descends one digit instead of failing.
 */
function between(a: string, b: string | null): string {
  if (b !== null) {
    // Skip the shared prefix (treating `a` as padded with zeros).
    let shared = 0;
    while ((a[shared] ?? ZERO) === b[shared]) shared += 1;
    if (shared > 0) return b.slice(0, shared) + between(a.slice(shared), b.slice(shared));
  }
  const low = digitOf(a[0]);
  const high = b === null ? BASE : digitOf(b[0]);
  if (high - low > 1) return DIGITS[Math.round((low + high) / 2)]!;
  // Adjacent first digits.
  if (b !== null && b.length > 1) return b[0]!; // a prefix of `b` sorts before it
  return DIGITS[low]! + between(a.slice(1), null);
}

/**
 * The key after the last one: bump its final digit ("V" → "W"), or extend it
 * once that digit is the largest ("z" → "z1"). Appending is the common case, and
 * halving the distance to the end would grow keys by a digit every few appends;
 * this grows them by one per ~60.
 */
function afterLast(last: string): string {
  const digit = digitOf(last.at(-1));
  return digit < BASE - 1 ? last.slice(0, -1) + DIGITS[digit + 1]! : last + DIGITS[1]!;
}

/** The key before the first one, mirroring `afterLast` ("W" → "V", "1" → "0z"). */
function beforeFirst(first: string): string {
  const digit = digitOf(first.at(-1));
  return digit > 1
    ? first.slice(0, -1) + DIGITS[digit - 1]!
    : first.slice(0, -1) + ZERO + DIGITS[BASE - 1]!;
}

/**
 * A key that sorts strictly between `before` and `after`. Pass null for "no
 * neighbour on that side" (before the first item / after the last).
 */
export function keyBetween(before: string | null, after: string | null): string {
  if (before !== null) assertKey(before);
  if (after !== null) assertKey(after);
  if (before !== null && after !== null && before >= after) {
    throw new Error(`Order keys out of order: ${before} >= ${after}`);
  }
  if (before === null && after === null) return DIGITS[BASE >> 1]!;
  if (after === null) return afterLast(before!);
  if (before === null) return beforeFirst(after);
  return between(before, after);
}

/** `count` evenly spaced, ascending keys: used to renumber a collection whose keys grew long. */
export function evenKeys(count: number): string[] {
  if (count <= 0) return [];
  // Enough digits that every key gets a distinct slot with room to spare.
  let length = 1;
  while (BASE ** length < (count + 1) * 4) length += 1;
  const slots = BASE ** length;
  const keys: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    let value = Math.floor((index * slots) / (count + 1));
    let key = '';
    for (let place = 0; place < length; place += 1) {
      key = DIGITS[value % BASE]! + key;
      value = Math.floor(value / BASE);
    }
    keys.push(key.replace(/0+$/, ''));
  }
  return keys;
}
