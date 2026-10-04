import { MOODS, type MoodKind } from '@rewatch/contracts';

/**
 * Pure helpers for the mood pages (colours, links, wording). The mood's name, tagline and what it is
 * for come from `MOODS` in the contracts; only how a mood looks is decided here.
 */

/** A hue (degrees) for each mood, so a tile and a chip read as the same mood everywhere. */
export const MOOD_HUE: Record<string, number> = {
  'feel-good': 48,
  cozy: 28,
  funny: 62,
  romantic: 340,
  heartbreaking: 215,
  tense: 8,
  scary: 280,
  dark: 255,
  'mind-bending': 180,
  epic: 20,
  adrenaline: 0,
  'thought-provoking': 200,
  chill: 150,
  energetic: 320,
  melancholy: 230,
};

/** The colours of a mood as CSS variables: a soft wash behind it and a stronger edge. */
export function moodColours(slug: string): Record<string, string> {
  const hue = MOOD_HUE[slug] ?? 220;
  return {
    '--mood-wash': `hsl(${hue} 70% 55% / 0.14)`,
    '--mood-edge': `hsl(${hue} 70% 55% / 0.4)`,
    '--mood-ink': `hsl(${hue} 60% 42%)`,
  };
}

export type MoodsKind = 'film' | 'series' | 'anime' | 'album';

export const MOODS_KINDS: ReadonlyArray<{ value: MoodsKind | undefined; label: string }> = [
  { value: undefined, label: 'Everything' },
  { value: 'film', label: 'Films' },
  { value: 'series', label: 'Series' },
  { value: 'anime', label: 'Anime' },
  { value: 'album', label: 'Albums' },
];

/** `/path?a=1&b=2` from the values that are set. */
function withQuery(base: string, params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.size > 0 ? `${base}?${query}` : base;
}

export const moodsHref = (kind?: MoodsKind) => withQuery('/moods', { kind });

export function moodHref(
  slug: string,
  options: { kind?: MoodsKind; seen?: 'show'; offset?: number } = {},
): string {
  return withQuery(`/moods/${slug}`, {
    kind: options.kind,
    seen: options.seen,
    offset: options.offset || undefined,
  });
}

export const isMoodsKind = (value: string | undefined): value is MoodsKind =>
  value === 'film' || value === 'series' || value === 'anime' || value === 'album';

/** The kinds a mood is offered for, in words: "films, series and albums". */
export function appliesToLine(appliesTo: readonly MoodKind[]): string {
  const words = appliesTo.map((kind) =>
    kind === 'album' ? 'albums' : kind === 'film' ? 'films' : 'series',
  );
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** How strongly a work fits: a word for the card. */
export function fitWord(fit: number): string {
  if (fit >= 80) return 'Perfect fit';
  if (fit >= 60) return 'Strong fit';
  if (fit >= 45) return 'Good fit';
  return 'Fits';
}

/** What a fit rests on: people's tags, or only the work's genres. */
export function fitBasis(votes: number): string {
  if (votes <= 0) return 'From its genres';
  return votes === 1 ? 'Tagged by 1 person' : `Tagged by ${votes} people`;
}

export const moodName = (slug: string): string | null =>
  MOODS.find((mood) => mood.slug === slug)?.name ?? null;

/** Why a person cannot tag a work, as a line under the chips. */
export function cannotVoteLine(reason: 'signed_out' | 'not_seen' | null): string | null {
  if (reason === 'not_seen') return 'Rate it, like it or mark it finished to say how it feels.';
  return null;
}
