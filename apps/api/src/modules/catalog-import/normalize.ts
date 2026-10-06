/**
 * Small pure helpers shared by providers and the importer.
 */

import { CONTENT_RATINGS, type ContentRating } from '@rewatch/contracts';

export { slugify } from '../../lib/slug';

/** Accepts YYYY, YYYY-MM or YYYY-MM-DD; returns a full date only when complete and valid. */
export function parseDate(value: string | null | undefined): {
  date: string | null;
  year: number | null;
} {
  if (!value) return { date: null, year: null };
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value.trim());
  if (!match) return { date: null, year: null };
  const year = Number(match[1]);
  if (year < 1800 || year > 2200) return { date: null, year: null };
  if (!match[2] || !match[3]) return { date: null, year };
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date
    ? { date: null, year }
    : { date, year };
}

/** `{ year, month, day }` parts (AniList) → YYYY-MM-DD. */
export function datePartsToString(
  parts?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null,
): string | null {
  if (!parts?.year) return null;
  if (!parts.month || !parts.day) return String(parts.year);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

/** Provider descriptions sometimes contain markup; Rewatch stores plain text. */
export function plainText(value: string | null | undefined, maxLength = 10_000): string | null {
  if (!value) return null;
  const text = value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

/** Trims and bounds a short provider string; empty → null. */
export function shortText(value: string | null | undefined, maxLength = 500): string | null {
  const text = value?.trim();
  if (!text) return null;
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

/** Keeps positive integers only. */
export function positiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** ISO 639-1/2 language code, lowercase, or null. */
export function languageCode(value: string | null | undefined): string | null {
  const code = value?.trim().toLowerCase();
  return code && /^[a-z]{2,3}$/.test(code) ? code : null;
}

/**
 * A certification as a provider writes it ("PG13", " R ", "TV-MA", "TVMA") on the scales Rewatch
 * keeps. "NR", "Unrated" and certifications of other countries are not ratings here: null.
 */
export function contentRating(value: string | null | undefined): ContentRating | null {
  const text = value?.trim().toUpperCase().replace(/\s+/g, '');
  if (!text) return null;
  const spelled = text.replace(/^TV([A-Z0-9])/, 'TV-$1').replace(/^(PG|NC)(\d\d)$/, '$1-$2');
  return (CONTENT_RATINGS as readonly string[]).includes(spelled)
    ? (spelled as ContentRating)
    : null;
}

/** The three-letter codes MusicBrainz uses for the languages people sing in, as the two-letter ones. */
const LANGUAGE_FROM_ISO3: Record<string, string | null> = {
  eng: 'en',
  fra: 'fr',
  fre: 'fr',
  deu: 'de',
  ger: 'de',
  spa: 'es',
  ita: 'it',
  por: 'pt',
  jpn: 'ja',
  kor: 'ko',
  zho: 'zh',
  chi: 'zh',
  cmn: 'zh',
  yue: 'zh',
  rus: 'ru',
  hin: 'hi',
  ara: 'ar',
  nld: 'nl',
  dut: 'nl',
  swe: 'sv',
  nor: 'no',
  nob: 'no',
  dan: 'da',
  fin: 'fi',
  pol: 'pl',
  tur: 'tr',
  ell: 'el',
  gre: 'el',
  heb: 'he',
  tha: 'th',
  vie: 'vi',
  ind: 'id',
  ukr: 'uk',
  ces: 'cs',
  cze: 'cs',
  hun: 'hu',
  ron: 'ro',
  rum: 'ro',
  pan: 'pa',
  ben: 'bn',
  tam: 'ta',
  tel: 'te',
  urd: 'ur',
  fas: 'fa',
  per: 'fa',
  isl: 'is',
  ice: 'is',
  cat: 'ca',
  hrv: 'hr',
  srp: 'sr',
  bul: 'bg',
  lat: 'la',
  afr: 'af',
  swa: 'sw',
  msa: 'ms',
  may: 'ms',
  // Not a language a person filters by: several languages, no words, not known.
  mul: null,
  zxx: null,
  und: null,
};

/**
 * MusicBrainz's ISO 639-3 code as the catalog keeps languages: the two-letter code where there is
 * one, else the three letters, null for "several", "no lyrics" and "unknown".
 */
export function languageFromIso3(value: string | null | undefined): string | null {
  const code = value?.trim().toLowerCase();
  if (!code) return null;
  if (code in LANGUAGE_FROM_ISO3) return LANGUAGE_FROM_ISO3[code] ?? null;
  return languageCode(code);
}

/** ISO 3166-1 alpha-2 country codes, uppercase, deduplicated. */
export function countryCodes(values: Array<string | null | undefined>): string[] {
  const codes = values
    .map((value) => value?.trim().toUpperCase())
    .filter((code): code is string => !!code && /^[A-Z]{2}$/.test(code));
  return [...new Set(codes)];
}
