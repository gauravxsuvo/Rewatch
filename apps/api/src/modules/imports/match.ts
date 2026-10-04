import { fold } from '../search/query';

/**
 * A title as the matcher compares it: case, accents and everything that is not a letter or a
 * digit set aside, so "Spider-Man: Into the Spider-Verse" and "spider man into the spiderverse"
 * are one. The database holds the same key (`media_film_title_key_idx`).
 */
export function titleKey(title: string): string {
  return fold(title).replace(/[^a-z0-9]+/g, '');
}

const SMALL_WORDS = new Set(['the', 'a', 'an', 'and']);

/** The words of a title that carry its meaning ("&" counts as "and", which then does not count). */
function words(title: string): string[] {
  return fold(title)
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '' && !SMALL_WORDS.has(word));
}

/** How much of two titles is shared, 0 to 1 (the words in common over all the words). */
export function similarity(a: string, b: string): number {
  const left = new Set(words(a));
  const right = new Set(words(b));
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

export interface WantedFilm {
  name: string;
  year: number | null;
}

export interface FilmCandidate {
  title: string;
  year: number | null;
}

/** Years differ by a little between sources (a festival showing against a release). */
const YEAR_SLACK = 1;
/** A title that matches exactly may be this far off in year: older films are dated loosely. */
const EXACT_TITLE_YEAR_SLACK = 3;
/** Without an exact title, this much shared wording is needed (and the year within one). */
const LOOSE_TITLE = 0.75;
/** Without a year to check, this much shared wording is needed. */
const STRICT_TITLE = 0.9;

/**
 * Which of the candidates is the film asked for, if any. A wrong match would put a film in
 * someone's diary that they never saw, so this is careful: the title must be the same (or
 * nearly), and the year close. The candidates are in the provider's order (its best first),
 * which breaks ties.
 */
export function pickCandidate<T extends FilmCandidate>(
  wanted: WantedFilm,
  candidates: readonly T[],
): T | null {
  const key = titleKey(wanted.name);
  // A title with no Latin letters or digits has no key: only the very same text matches it.
  const plain = wanted.name.trim().toLowerCase();
  const scored = candidates.map((candidate, order) => {
    const exact =
      key === ''
        ? candidate.title.trim().toLowerCase() === plain
        : titleKey(candidate.title) === key;
    const gap =
      wanted.year !== null && candidate.year !== null
        ? Math.abs(candidate.year - wanted.year)
        : null;
    return {
      candidate,
      order,
      exact,
      gap,
      similarity: exact ? 1 : similarity(wanted.name, candidate.title),
    };
  });
  const fits = scored.filter((entry) => {
    if (entry.exact) return entry.gap === null || entry.gap <= EXACT_TITLE_YEAR_SLACK;
    if (entry.gap === null) return entry.similarity >= STRICT_TITLE;
    return entry.gap <= YEAR_SLACK && entry.similarity >= LOOSE_TITLE;
  });
  fits.sort(
    (a, b) =>
      Number(b.exact) - Number(a.exact) ||
      (a.gap ?? YEAR_SLACK) - (b.gap ?? YEAR_SLACK) ||
      b.similarity - a.similarity ||
      a.order - b.order,
  );
  return fits[0]?.candidate ?? null;
}
