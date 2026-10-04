/**
 * Provider genre vocabularies → Rewatch genre slugs (seeded in `genres`). Unknown
 * provider genres are dropped rather than invented: the curated list is the
 * vocabulary every taste feature is computed on.
 */

const TMDB: Record<string, string[]> = {
  action: ['action'],
  adventure: ['adventure'],
  'action & adventure': ['action', 'adventure'],
  animation: ['animation'],
  comedy: ['comedy'],
  crime: ['crime'],
  documentary: ['documentary'],
  drama: ['drama'],
  family: ['family'],
  kids: ['family'],
  fantasy: ['fantasy'],
  history: ['history'],
  horror: ['horror'],
  music: ['musical'],
  mystery: ['mystery'],
  romance: ['romance'],
  'science fiction': ['science-fiction'],
  'sci-fi & fantasy': ['science-fiction', 'fantasy'],
  thriller: ['thriller'],
  war: ['war'],
  'war & politics': ['war'],
  western: ['western'],
};

const ANILIST: Record<string, string[]> = {
  action: ['action'],
  adventure: ['adventure'],
  comedy: ['comedy'],
  drama: ['drama'],
  fantasy: ['fantasy'],
  horror: ['horror'],
  music: ['musical'],
  mystery: ['mystery'],
  romance: ['romance'],
  'sci-fi': ['science-fiction'],
  'slice of life': ['slice-of-life'],
  sports: ['sports'],
  thriller: ['thriller'],
};

/**
 * MusicBrainz genres are free-form and specific ("alternative rock", "art pop").
 * Rules are checked in order; every matching rule contributes.
 */
const MUSICBRAINZ_RULES: Array<[RegExp, string]> = [
  [/\bart rock\b/, 'art-rock'],
  [/\balternative\b/, 'alternative'],
  [/\bindie\b/, 'indie'],
  [/\brock\b/, 'rock'],
  [/\bpop\b/, 'pop'],
  [/\bhip[ -]?hop\b|\brap\b/, 'hip-hop'],
  [/\br&b\b|\brnb\b|rhythm and blues/, 'r-and-b'],
  [/\bsoul\b/, 'soul'],
  [/\bjazz\b/, 'jazz'],
  [/\belectronic\b|\belectronica\b|\btechno\b|\bhouse\b|\bidm\b/, 'electronic'],
  [/\bambient\b/, 'ambient'],
  [/\bclassical\b|\bmodern classical\b/, 'classical'],
  [/\bfolk\b/, 'folk'],
  [/\bcountry\b/, 'country'],
  [/\bmetal\b/, 'metal'],
  [/\bpunk\b/, 'punk'],
  [/\bblues\b/, 'blues'],
  [/\bfunk\b/, 'funk'],
  [/\bexperimental\b|\bavant-garde\b/, 'experimental'],
  [/\bfilm score\b|\bsoundtrack\b/, 'soundtrack'],
];

function lookup(table: Record<string, string[]>, names: string[]): string[] {
  return unique(names.flatMap((name) => table[name.trim().toLowerCase()] ?? []));
}

export const mapTmdbGenres = (names: string[]) => lookup(TMDB, names);
export const mapAniListGenres = (names: string[]) => lookup(ANILIST, names);

/** Considers only genres with enough votes to be meaningful. */
export function mapMusicBrainzGenres(genres: Array<{ name: string; count?: number }>): string[] {
  const top = Math.max(1, ...genres.map((genre) => genre.count ?? 1));
  const meaningful = genres.filter((genre) => (genre.count ?? 1) >= Math.max(1, top / 4));
  return unique(
    meaningful.flatMap(({ name }) => {
      const lower = name.toLowerCase();
      return MUSICBRAINZ_RULES.filter(([pattern]) => pattern.test(lower)).map(([, slug]) => slug);
    }),
  );
}

export function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
