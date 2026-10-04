import type { TasteComponent, TasteMatch, TasteProfile, TasteTrait } from '@rewatch/contracts';
import { personHref, profileHref } from '@/lib/media';

/**
 * Pure helpers for the taste pages (wording, links, bar scaling), kept apart from the
 * components so the rules are unit-tested.
 */

export const tasteHref = (username: string) => profileHref(username, 'taste');
export const matchHref = (username: string) => profileHref(username, 'match');

/** The lists of a profile's traits, in the order the page shows them. */
export const TRAIT_LISTS = [
  { key: 'genres', title: 'Genres' },
  { key: 'formats', title: 'Formats' },
  { key: 'directors', title: 'Directors' },
  { key: 'creators', title: 'Creators' },
  { key: 'actors', title: 'Actors' },
  { key: 'artists', title: 'Artists' },
] as const satisfies ReadonlyArray<{ key: keyof TasteProfile['traits']; title: string }>;

export type TraitListKey = (typeof TRAIT_LISTS)[number]['key'];

/** Where a genre, format or person leads; decades and kinds lead nowhere. */
export function traitHref(trait: Pick<TasteTrait, 'type' | 'slug' | 'domain'>): string | null {
  if (!trait.slug) return null;
  if (trait.type === 'genre' || trait.type === 'format') {
    return `/browse?genre=${encodeURIComponent(trait.slug)}`;
  }
  if (trait.type === 'decade' || trait.type === 'kind') return null;
  return personHref({ slug: trait.slug, domain: trait.domain ?? 'screen' });
}

/** A bar's width in percent: the strongest fills it, anything present stays visible. */
export const strengthWidth = (strength: number) => Math.max(4, Math.min(100, Math.round(strength)));

/** Type size for a word in the signature cloud: from 1rem for the faintest to 2rem for the strongest. */
export function cloudSize(strength: number): string {
  const clamped = Math.max(0, Math.min(100, strength));
  return `${(1 + (clamped / 100) * 1).toFixed(2)}rem`;
}

const lower = (label: string) => label.toLowerCase();

/** Joins words the way a sentence does: "a", "a and b", "a, b and c". */
export function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

const PERSON_NOUN = {
  director: 'the films of',
  creator: 'the series of',
  artist: 'the music of',
  actor: 'anything with',
} as const;

/**
 * One sentence about a person's taste, from the strongest of their traits: "Mostly science
 * fiction and thriller, from the 2010s, and drawn to the films of Denis Villeneuve."
 * Null when there is not enough to say.
 */
export function describeTaste(profile: TasteProfile): string | null {
  if (!profile.ready) return null;
  const strong = (list: readonly TasteTrait[], at = 40) => list.filter((t) => t.strength >= at);
  const subjects = [
    ...strong(profile.traits.formats, 60).slice(0, 1),
    ...strong(profile.traits.genres).slice(0, 2),
  ].map((trait) => lower(trait.label));
  const parts: string[] = [];
  if (subjects.length > 0) parts.push(`Mostly ${joinWords(subjects)}`);
  const decade = profile.traits.decades.find((trait) => trait.strength >= 70);
  if (decade) parts.push(`from the ${decade.label}`);
  let sentence = parts.join(', ');
  // The person that marks them most: a director before a creator, an artist before an actor.
  const lead =
    profile.traits.directors.find((t) => t.strength >= 70) ??
    profile.traits.creators.find((t) => t.strength >= 70) ??
    profile.traits.artists.find((t) => t.strength >= 70) ??
    profile.traits.actors.find((t) => t.strength >= 70);
  if (lead) {
    const noun = PERSON_NOUN[lead.type as keyof typeof PERSON_NOUN] ?? 'the work of';
    const lean = `${noun} ${lead.label}`;
    sentence = sentence ? `${sentence}, and drawn to ${lean}` : `Drawn to ${lean}`;
  }
  return sentence ? `${sentence}.` : null;
}

/** What a score means, in a few words. */
export function scoreWord(score: number): string {
  if (score >= 85) return 'Near-identical taste';
  if (score >= 70) return 'Very close taste';
  if (score >= 50) return 'Similar taste';
  if (score >= 30) return 'Some taste in common';
  if (score >= 10) return 'Different tastes';
  return 'Little in common';
}

/** How much to trust the score: shown beside it when it is an early read. */
export function confidenceNote(confidence: number): string | null {
  if (confidence < 0.35) return 'A first impression: you have little in common on record yet.';
  if (confidence < 0.65) return 'An early read: it firms up as you both log more.';
  return null;
}

export const COMPONENT_COPY: Record<TasteComponent, { title: string; help: string }> = {
  features: {
    title: 'What you lean towards',
    help: 'The genres, formats, decades and people your watching and listening favours, with the common ones counting for less.',
  },
  ratings: {
    title: 'How you rate what you both saw',
    help: 'Whether you rank the titles you both rated the same way, each against your own average.',
  },
  loves: {
    title: 'What you both love',
    help: 'Titles you both rated four stars or more or liked; a favourite few others have counts for more.',
  },
};

/** The part's value for display: ratings can be negative, which reads as disagreement. */
export function componentWord(key: TasteComponent, value: number | null): string {
  if (value === null) {
    return key === 'ratings'
      ? 'Not enough titles rated by both'
      : key === 'loves'
        ? 'Nobody’s favourites to compare yet'
        : 'Nothing to compare yet';
  }
  if (key === 'ratings' && value < 0) return 'You tend to disagree';
  if (value >= 80) return 'Almost the same';
  if (value >= 55) return 'A lot alike';
  if (value >= 30) return 'Some overlap';
  if (value > 0) return 'A little overlap';
  return key === 'loves' ? 'No favourites in common yet' : 'No pattern in common';
}

/** The message when a match cannot be worked out yet. */
export function notReadyMessage(
  match: Pick<TasteMatch, 'status' | 'need' | 'yourTitles' | 'theirTitles'>,
) {
  if (match.status === 'you_need_more') {
    const more = Math.max(1, match.need - match.yourTitles);
    return `Rate or log ${more} more ${more === 1 ? 'title' : 'titles'} and Rewatch can compare your taste. It needs at least ${match.need}.`;
  }
  const more = Math.max(1, match.need - match.theirTitles);
  return `They have not rated or logged enough yet: ${more} more ${more === 1 ? 'title' : 'titles'} and a match can be worked out.`;
}

/** "3 favourites in common", or null for none. */
export function favouritesLine(count: number): string | null {
  if (count <= 0) return null;
  return `${count} ${count === 1 ? 'favourite' : 'favourites'} in common`;
}

/** The circle of a score ring, as `stroke-dasharray` pieces for a circle of radius `radius`. */
export function ringDash(score: number, radius: number): { filled: number; gap: number } {
  const circumference = 2 * Math.PI * radius;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * circumference;
  return { filled, gap: circumference - filled };
}

/** How many of each list may reach the signature, in the order that decides ties. */
const SIGNATURE_SHARE = [
  ['genres', 3],
  ['formats', 1],
  ['directors', 2],
  ['artists', 2],
  ['creators', 1],
  ['decades', 1],
  ['actors', 1],
] as const satisfies ReadonlyArray<readonly [keyof TasteProfile['traits'], number]>;

/**
 * The traits that mark a person most, across the types: the best few of each that are strong
 * enough, strongest first. A decade or a format alone does not make a signature, so these
 * come in only when they are strong.
 */
export function signatureOf(profile: TasteProfile, limit = 10): TasteTrait[] {
  const picked = SIGNATURE_SHARE.flatMap(([list, count], order) =>
    profile.traits[list]
      .filter((trait) => trait.strength >= (list === 'decades' || list === 'formats' ? 70 : 40))
      .slice(0, count)
      .map((trait) => ({ trait, order })),
  );
  return picked
    .sort((a, b) => b.trait.strength - a.trait.strength || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.trait);
}

/**
 * What a part of a match added to the score: its weight × how well it is backed × its value,
 * in points out of the part's own weight (so the parts add up to the score, give or take rounding).
 */
export function partPoints(part: { weight: number; confidence: number; value: number | null }): {
  earned: number;
  of: number;
} {
  const of = Math.round(part.weight * 100);
  if (part.value === null) return { earned: 0, of };
  return { earned: Math.round(part.weight * part.confidence * part.value), of };
}
