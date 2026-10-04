/**
 * Turning what a person typed into what the database compares (ADR-044). The
 * stored side is `immutable_unaccent(lower(…))` (see the catalog migration);
 * `fold` does the same here, so a query and a title meet in the same alphabet.
 */

/** Letters `NFKD` does not take apart, which the `unaccent` dictionary spells out. */
const SPELLED_OUT: Record<string, string> = {
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ł: 'l',
  ı: 'i',
};

/** Lowercase, accents removed ("Amélie" → "amelie", "Ørsted" → "orsted"). */
export function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[øæœßđðþłı]/g, (letter) => SPELLED_OUT[letter] ?? letter);
}

const MAX_WORDS = 8;
/** "Dune 2021": a trailing year favours that year without excluding anything else. */
const YEAR = /^(?:18|19|20|21)\d\d$/;
/** Works are announced a year or two ahead; "Blade Runner 2049" is a title, not a year. */
const YEARS_AHEAD = 2;

export interface SearchTerms {
  /** Folded words (letters and digits only), the year removed. */
  words: string[];
  /** `'dune':* & 'pa':*` for `to_tsquery('simple', …)`: lexemes are quoted, so no input forms syntax. */
  tsQuery: string;
  /** The words joined by a space: compared with titles normalised the same way. */
  needle: string;
  /** As `needle`, with the year kept ("wonder woman 1984" is a title too). */
  fullNeedle: string;
  /** A year typed after other words ("dune 2021", "dune (2021)"). */
  year: number | null;
  /** The whole query folded and trimmed, spaces kept (display names, usernames). */
  folded: string;
}

/** Null when nothing searchable is left (only punctuation, say). */
export function parseSearch(text: string, now: Date = new Date()): SearchTerms | null {
  const folded = fold(text).trim().replace(/\s+/g, ' ');
  const all = folded
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, MAX_WORDS);
  if (all.length === 0) return null;
  let year: number | null = null;
  let words = all;
  const last = all.at(-1)!;
  if (all.length >= 2 && YEAR.test(last) && Number(last) <= now.getFullYear() + YEARS_AHEAD) {
    year = Number(last);
    words = all.slice(0, -1);
  }
  return {
    words,
    tsQuery: words.map((word) => `'${word}':*`).join(' & '),
    needle: words.join(' '),
    fullNeedle: all.join(' '),
    year,
    folded,
  };
}

/** `LIKE` pattern matching text that starts with `prefix` (wildcards in it taken literally). */
export function likePrefix(prefix: string): string {
  return `${prefix.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

const SNIPPET_LENGTH = 240;

/**
 * The stretch of a review that matches the search: a window around the first
 * place a word occurs (accents and case ignored), cut at word boundaries with an
 * ellipsis where text was left out. Plain text; the caller escapes nothing.
 */
export function snippetAround(body: string, words: readonly string[]): string {
  const text = body.replace(/\s+/g, ' ').trim();
  if (text.length <= SNIPPET_LENGTH) return text;
  // Folding can change the length of a character ("ß" → "ss"), so positions are
  // searched word by word on the folded text of equal-length pieces.
  const pieces = Array.from(text);
  const foldedAt: number[] = [];
  let foldedText = '';
  for (let index = 0; index < pieces.length; index++) {
    foldedAt.push(foldedText.length);
    foldedText += fold(pieces[index]!);
  }
  let at = -1;
  for (const word of words) {
    const found = foldedText.indexOf(word);
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  let center = 0;
  if (at !== -1) {
    const index = foldedAt.findIndex((position) => position >= at);
    center = index === -1 ? 0 : index;
  }
  let start = Math.max(0, center - Math.floor(SNIPPET_LENGTH / 3));
  let end = Math.min(pieces.length, start + SNIPPET_LENGTH);
  start = Math.max(0, end - SNIPPET_LENGTH);
  // Move to word boundaries so the snippet does not start or end mid-word.
  if (start > 0) {
    const space = pieces.indexOf(' ', start);
    if (space !== -1 && space < start + 24) start = space + 1;
  }
  if (end < pieces.length) {
    const space = pieces.lastIndexOf(' ', end);
    if (space > end - 24 && space > start) end = space;
  }
  const slice = pieces.slice(start, end).join('').trim();
  return `${start > 0 ? '… ' : ''}${slice}${end < pieces.length ? ' …' : ''}`;
}
