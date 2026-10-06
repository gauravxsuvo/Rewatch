import {
  AGE_CHOICES,
  EXPLICIT_CHOICES,
  type AgeChoice,
  type ContentRating,
  type ExplicitChoice,
} from '@rewatch/contracts';

/**
 * What narrows works beyond kind and genre: the original language, the age rating and the lyrics.
 * Browse and Search both carry them in the address, so a filtered page can be shared.
 */
export interface Facts {
  language?: string;
  /** Alternatives: a work with any of these ratings passes. */
  rated?: AgeChoice[];
  explicit?: ExplicitChoice;
}

export const AGE_LABEL: Record<AgeChoice, string> = {
  g: 'G',
  pg: 'PG',
  pg13: 'PG-13',
  r: 'R',
  nc17: 'NC-17',
};

/** What each age choice holds: the film and the television certifications that mean the same. */
export const AGE_NOTE: Record<AgeChoice, string> = {
  g: 'Everyone. Holds G, TV-G and TV-Y.',
  pg: 'Parental guidance. Holds PG, TV-PG and TV-Y7.',
  pg13: 'Teens and up. Holds PG-13 and TV-14.',
  r: 'Adults. Holds R and TV-MA.',
  nc17: 'Adults only. Holds NC-17.',
};

/** What a certification says, for the page of a work. */
export const RATING_HINT: Record<ContentRating, string> = {
  G: 'General audiences',
  PG: 'Parental guidance suggested',
  'PG-13': 'Parents strongly cautioned: some material may be unsuitable under 13',
  R: 'Restricted: under 17 needs a parent or guardian',
  'NC-17': 'Adults only',
  'TV-Y': 'Suitable for all children',
  'TV-Y7': 'Directed to children 7 and older',
  'TV-G': 'Suitable for all ages',
  'TV-PG': 'Parental guidance suggested',
  'TV-14': 'Parents strongly cautioned: may be unsuitable under 14',
  'TV-MA': 'Mature audiences only: may be unsuitable under 17',
};

export const EXPLICIT_LABEL: Record<ExplicitChoice, string> = {
  yes: 'Explicit lyrics',
  no: 'No explicit lyrics',
};

const LANGUAGE = /^[a-z]{2,3}$/;

/** A language code from an address, or nothing. */
export function parseLanguage(value: string | undefined): string | undefined {
  return value && LANGUAGE.test(value) ? value : undefined;
}

/** Age choices from an address (`pg,pg13`): the ones that exist, once each, in their usual order. */
export function parseRated(value: string | undefined): AgeChoice[] | undefined {
  if (!value) return undefined;
  const wanted = new Set(value.split(',').map((part) => part.trim()));
  const list = AGE_CHOICES.filter((choice) => wanted.has(choice));
  return list.length > 0 ? list : undefined;
}

export function parseExplicit(value: string | undefined): ExplicitChoice | undefined {
  return (EXPLICIT_CHOICES as readonly string[]).includes(value ?? '')
    ? (value as ExplicitChoice)
    : undefined;
}

/** All three, read from the parts of an address. */
export function parseFacts(params: {
  language?: string;
  rated?: string;
  explicit?: string;
}): Facts {
  return {
    language: parseLanguage(params.language),
    rated: parseRated(params.rated),
    explicit: parseExplicit(params.explicit),
  };
}

/** The age choices with one added or taken away; nothing when none is left. */
export function toggleAge(
  current: readonly AgeChoice[] | undefined,
  choice: AgeChoice,
): AgeChoice[] | undefined {
  const set = new Set(current ?? []);
  if (!set.delete(choice)) set.add(choice);
  const list = AGE_CHOICES.filter((candidate) => set.has(candidate));
  return list.length > 0 ? list : undefined;
}

/** `pg,pg13` for an address, or nothing. */
export function ratedParam(rated: readonly AgeChoice[] | undefined): string | undefined {
  return rated && rated.length > 0 ? rated.join(',') : undefined;
}

/** What the rating filter is set to, in a word or two ("Any", "R", "PG, PG-13", "Explicit"). */
export function ratingSummary(facts: Pick<Facts, 'rated' | 'explicit'>): string {
  const parts = [
    ...(facts.rated ?? []).map((choice) => AGE_LABEL[choice]),
    ...(facts.explicit ? [facts.explicit === 'yes' ? 'Explicit' : 'Clean'] : []),
  ];
  return parts.length > 0 ? parts.join(', ') : 'Any';
}

/** Whether any of the three narrows the works. */
export function hasFacts(facts: Facts): boolean {
  return facts.language !== undefined || facts.rated !== undefined || facts.explicit !== undefined;
}

/** The facts as the address parameters the API takes. */
export function factParams(facts: Facts): Record<string, string> {
  const params: Record<string, string> = {};
  if (facts.language) params.language = facts.language;
  const rated = ratedParam(facts.rated);
  if (rated) params.rated = rated;
  if (facts.explicit) params.explicit = facts.explicit;
  return params;
}
