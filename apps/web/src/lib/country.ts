/** Which country a visitor wants streaming offers for. Streaming differs by country, so it is asked once and remembered. */

export const COUNTRY_COOKIE = 'rw_country';

/** A year, as the cookie lives. */
export const COUNTRY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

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
