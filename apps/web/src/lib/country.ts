/** Which country a visitor wants streaming offers for. Streaming differs by country, so it is asked once and remembered. */

import { countryName } from './media';
import { fold } from './search';

export const COUNTRY_COOKIE = 'rw_country';

/** A year, as the cookie lives. */
export const COUNTRY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Remembers a visitor's choice of country, for the next page they open (browser only). */
export function rememberCountry(code: string): void {
  document.cookie = `${COUNTRY_COOKIE}=${code}; path=/; max-age=${COUNTRY_COOKIE_MAX_AGE}; samesite=lax`;
}

/** Codes an edge sends for "unknown" or "Tor", which are not countries. */
const NOT_A_COUNTRY = new Set(['XX', 'T1', 'ZZ']);

/** An ISO 3166-1 alpha-2 code, uppercased; null for anything else (and for the edge's "unknown"). */
export function parseCountry(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase();
  return code && /^[A-Z]{2}$/.test(code) && !NOT_A_COUNTRY.has(code) ? code : null;
}

/** The region of the first language the browser asks for: `en-IN,en;q=0.9` is IN, `fr` has none. */
export function regionFromAcceptLanguage(value: string | null | undefined): string | null {
  const first = value?.split(',')[0]?.split(';')[0]?.trim();
  const region = first?.split('-').find((part, index) => index > 0 && /^[A-Za-z]{2}$/.test(part));
  return parseCountry(region);
}

/**
 * The country to show offers for: the one the visitor chose, else the edge's guess from their
 * address, else the region of their browser's language. Null when none of them says (the API then
 * picks the best country it has offers for).
 */
export function pickCountry(sources: {
  chosen?: string | null;
  edge?: string | null;
  acceptLanguage?: string | null;
}): string | null {
  return (
    parseCountry(sources.chosen) ??
    parseCountry(sources.edge) ??
    regionFromAcceptLanguage(sources.acceptLanguage)
  );
}

// ── Choosing a country ──────────────────────────────────────────────────────

/**
 * Every country and territory that has an ISO 3166-1 alpha-2 code, and Kosovo, which has none of
 * its own but is the code the network edge and the film databases use for it.
 */
export const ALL_COUNTRIES: readonly string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ ' +
  'BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ ' +
  'DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY ' +
  'HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY ' +
  'MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
  'NA NC NE NF NG NI NL NO NP NR NU NZ OM ' +
  'PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ ' +
  'TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
  'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ');

/** Other names people type for a country, where the English name does not hold them. */
const ALSO_CALLED: Record<string, readonly string[]> = {
  AE: ['uae', 'emirates', 'dubai'],
  CD: ['drc', 'democratic republic of the congo'],
  CG: ['republic of the congo'],
  CI: ['ivory coast'],
  CV: ['cabo verde', 'cape verde'],
  CZ: ['czech republic'],
  GB: [
    'uk',
    'u.k.',
    'britain',
    'great britain',
    'england',
    'scotland',
    'wales',
    'northern ireland',
  ],
  HK: ['hong kong'],
  IR: ['persia'],
  KP: ['korea', 'dprk'],
  KR: ['korea', 'republic of korea'],
  LA: ['lao'],
  MK: ['macedonia'],
  MM: ['burma'],
  MO: ['macau'],
  NL: ['holland'],
  PS: ['palestine'],
  RU: ['russian federation'],
  SZ: ['swaziland'],
  TL: ['east timor'],
  TR: ['turkey', 'turkiye'],
  US: ['usa', 'u.s.', 'u.s.a.', 'america', 'united states of america'],
  VA: ['vatican', 'holy see'],
};

export interface CountryEntry {
  code: string;
  label: string;
  /** The title has offers here (shown first, and marked while searching). */
  offers: boolean;
}

const byLabel = (a: CountryEntry, b: CountryEntry) => a.label.localeCompare(b.label, 'en');

/**
 * Every country to choose from: all of them, plus any code the source knows offers in and the one
 * chosen now, whatever they are. Each is named in English; the order is by name.
 */
export function countryEntries(
  current: string,
  withOffers: readonly string[],
  name: (code: string) => string = countryName,
): CountryEntry[] {
  const offers = new Set(withOffers);
  const codes = new Set([...ALL_COUNTRIES, ...withOffers, current]);
  return [...codes]
    .map((code) => ({ code, label: name(code), offers: offers.has(code) }))
    .sort(byLabel);
}

/** What the list shows before anything is typed: where the title is available, then the rest. */
export function countrySections(
  entries: readonly CountryEntry[],
): Array<{ heading: string | null; entries: CountryEntry[] }> {
  const here = entries.filter((entry) => entry.offers);
  if (here.length === 0) return [{ heading: null, entries: [...entries] }];
  return [
    { heading: 'Available for this title', entries: here },
    { heading: 'Other countries', entries: entries.filter((entry) => !entry.offers) },
  ];
}

/** The words of a name as typed: accents and case ignored, "&" the same as "and". */
const searchable = (text: string) => fold(text).replace(/&/g, ' and ');
const wordsOf = (text: string) =>
  searchable(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * The countries a typed text finds, best first: the name (or another name people use for it) the
 * text is or starts, then names with every typed word starting a word, then the two-letter code,
 * then names with the text anywhere. Equal matches are by name. Nothing typed gives every country.
 */
export function searchCountries(entries: readonly CountryEntry[], query: string): CountryEntry[] {
  const typed = wordsOf(query);
  if (typed.length === 0) return [...entries];
  const whole = typed.join(' ');
  const ranked: Array<{ entry: CountryEntry; rank: number }> = [];
  for (const entry of entries) {
    const names = [entry.label, ...(ALSO_CALLED[entry.code] ?? [])].map((name) =>
      wordsOf(name).join(' '),
    );
    let rank = Infinity;
    for (const name of names) {
      if (name === whole) rank = Math.min(rank, 0);
      else if (name.startsWith(whole)) rank = Math.min(rank, 1);
      else {
        const words = name.split(' ');
        if (typed.every((word) => words.some((candidate) => candidate.startsWith(word)))) {
          rank = Math.min(rank, 2);
        } else if (typed.every((word) => name.includes(word))) rank = Math.min(rank, 4);
      }
    }
    if (entry.code.toLowerCase() === whole) rank = Math.min(rank, 3);
    if (rank !== Infinity) ranked.push({ entry, rank });
  }
  return ranked.sort((a, b) => a.rank - b.rank || byLabel(a.entry, b.entry)).map((r) => r.entry);
}
