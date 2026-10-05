import type { Favourites, FavouriteCategory } from '@rewatch/contracts';

/** The picture sent to Stories and Status is 9:16, at the size phones expect. */
export const SHARE_CARD = { width: 1080, height: 1920 } as const;

export const SHARE_LOOKS = ['night', 'paper', 'ember'] as const;
export type ShareLook = (typeof SHARE_LOOKS)[number];

export const SHARE_LOOK_LABEL: Record<ShareLook, string> = {
  night: 'Night',
  paper: 'Paper',
  ember: 'Ember',
};

/** The look asked for in an address, or the default. */
export function parseLook(value: string | null | undefined): ShareLook {
  return SHARE_LOOKS.find((look) => look === value) ?? 'night';
}

/** The characters the bundled fonts hold: Latin letters and digits, accents, and ordinary punctuation. */
const PRINTABLE: Array<[number, number]> = [
  [0x20, 0x7e],
  [0xa0, 0xff],
  [0x2010, 0x2027],
  [0x2030, 0x205e],
  [0x20ac, 0x20ac],
  [0x2122, 0x2122],
];

/**
 * Only plain Latin text is set on the card: the bundled fonts hold nothing else, and anything
 * else would print as empty boxes (emoji would also mean fetching pictures of them from a CDN).
 */
export function drawable(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (!PRINTABLE.some(([low, high]) => code >= low && code <= high)) return false;
  }
  return true;
}

/**
 * Text written by someone else (a review, a list description), made safe to draw: anything the
 * fonts cannot set (other scripts, emoji) is dropped and spaces are tidied. Empty when nothing
 * is left, so the card can say something else instead of printing empty boxes.
 */
export function printable(text: string): string {
  let kept = '';
  for (const char of text.replace(/\s+/g, ' ')) if (drawable(char)) kept += char;
  return kept.replace(/ {2,}/g, ' ').trim();
}

/** The start of a text, cut at a word, with an ellipsis when something was left out. */
export function snippet(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.\u2010-\u2015-]+$/, '')}…`;
}

/**
 * The words of a review that may go on a picture, cut to `max` characters. None when the review
 * has spoilers (a picture goes wherever it is sent, so the text is never printed, even for a
 * reader who is past the spoiler shield), when its text is hidden from this reader, or when
 * nothing in it can be set in the fonts.
 */
export function quoteOf(
  review: { body: string | null; containsSpoilers: boolean },
  max: number,
): { quote: string | null; spoilers: boolean } {
  if (review.containsSpoilers) return { quote: null, spoilers: true };
  const text = review.body ? printable(review.body) : '';
  return { quote: text ? snippet(text, max) : null, spoilers: false };
}

/** A rating (0 to 100, in tens) as half stars, 0 to 10. */
export const halvesOf = (rating: number | null): number =>
  rating === null ? 0 : Math.min(Math.max(Math.round(rating / 10), 0), 10);

/** The title to print: the title if it can be set, else the original title, else nothing. */
export function printableTitle(title: string, originalTitle: string | null): string {
  if (drawable(title)) return title;
  return originalTitle && drawable(originalTitle) ? originalTitle : printable(title);
}

/** A long title is set smaller so it stays on two lines. */
export function titleSize(title: string, sizes: [number, number, number, number]): number {
  if (title.length <= 16) return sizes[0];
  if (title.length <= 28) return sizes[1];
  if (title.length <= 44) return sizes[2];
  return sizes[3];
}

const NAME_LIMIT = 36;

/** What to print as the name, and whether the @handle under it still says something new. */
export function cardIdentity(
  displayName: string | null,
  username: string,
): { name: string; showHandle: boolean } {
  const wanted = displayName?.trim().replace(/\s+/g, ' ') ?? '';
  if (!wanted || !drawable(wanted)) return { name: username, showHandle: false };
  const name =
    wanted.length > NAME_LIMIT ? `${wanted.slice(0, NAME_LIMIT - 1).trimEnd()}…` : wanted;
  return { name, showHandle: true };
}

/** A long name is set smaller so it stays on one or two lines. */
export function nameSize(name: string): number {
  if (name.length <= 14) return 92;
  if (name.length <= 20) return 80;
  if (name.length <= 28) return 66;
  return 54;
}

export function initialsOf(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
  return letters || '?';
}

/** "1,284" for 1284 hours, from minutes. */
export const hoursOf = (minutes: number) => Math.round(minutes / 60).toLocaleString('en');

export interface ShelfItem {
  id: string;
  title: string;
  year: number | null;
  imageUrl: string | null;
}

export interface Shelf {
  category: FavouriteCategory;
  label: string;
  /** Albums and songs have square covers; films, series and anime are posters. */
  square: boolean;
  items: ShelfItem[];
}

const SHELVES: Array<{ category: FavouriteCategory; label: string; square: boolean }> = [
  { category: 'film', label: 'Favourite films', square: false },
  { category: 'series', label: 'Favourite series', square: false },
  { category: 'anime', label: 'Favourite anime', square: false },
  { category: 'album', label: 'Favourite albums', square: true },
  { category: 'track', label: 'Favourite songs', square: true },
];

export const SHELF_SIZE = 4;

/** The first category the person has favourites in, with up to four of them. */
export function pickShelf(favourites: Favourites | null): Shelf | null {
  if (!favourites) return null;
  for (const shelf of SHELVES) {
    const items = (
      favourites.categories.find((entry) => entry.category === shelf.category)?.items ?? []
    )
      .flatMap((item) => (item.media ? [item.media] : []))
      .slice(0, SHELF_SIZE)
      .map<ShelfItem>((media) => ({
        id: media.id,
        title: media.title,
        year: media.releaseYear,
        imageUrl: media.posterUrl,
      }));
    if (items.length > 0) return { ...shelf, items };
  }
  return null;
}

/**
 * Pictures are fetched on the server and sent inside the card, so only places we already show
 * artwork from are asked: the same list `next.config.ts` allows for the image optimiser.
 */
export function isTrustedArtwork(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname;
  return (
    host === 'image.tmdb.org' ||
    host === 's4.anilist.co' ||
    host === 'coverartarchive.org' ||
    host === 'archive.org' ||
    host.endsWith('.archive.org')
  );
}
