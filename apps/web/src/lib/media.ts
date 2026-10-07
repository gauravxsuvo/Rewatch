import type {
  ExternalLink,
  MediaAddress,
  MediaKind,
  PersonSummary,
  RelationType,
} from '@rewatch/contracts';

/** Links out to a work or person that are worth showing: not to the databases the catalog is filled from. */
export function outboundLinks(links: ExternalLink[]): ExternalLink[] {
  return links.filter((link) => !/^(tmdb|anilist|musicbrainz)/.test(link.provider));
}

/**
 * Web URL of a media item from its API address:
 * `{ series, severance, [1, 4] }` → `/series/severance/season/1/episode/4`.
 */
export function mediaHref(address: MediaAddress): string {
  const base = `/${address.kind}/${address.slug}`;
  const [season, episode] = address.path;
  if (season === undefined) return base;
  if (episode === undefined) return `${base}/season/${season}`;
  return `${base}/season/${season}/episode/${episode}`;
}

/** An uploaded file that lives at a full https address (on the CDN), not on the API. */
export const isFileOnCdn = (path: string): boolean => /^https:\/\//i.test(path);

/**
 * Browser URL of an uploaded file: a CDN address as it is, or an API path (`/v1/files/…`),
 * which is proxied under /api.
 */
export function fileSrc(path: string | null | undefined): string | null {
  if (!path) return null;
  return isFileOnCdn(path) ? path : `/api${path}`;
}

/** The pages under a profile. */
export type ProfileSection =
  | 'followers'
  | 'following'
  | 'diary'
  | 'ratings'
  | 'backlog'
  | 'reviews'
  | 'lists'
  | 'activity'
  | 'stats'
  | 'taste'
  | 'match'
  | 'socials';

/** Profile URL. */
export function profileHref(username: string, section?: ProfileSection): string {
  return section ? `/@${username}/${section}` : `/@${username}`;
}

/** Artists and bands live under /artist, everyone else under /person. */
export function personHref(person: Pick<PersonSummary, 'slug' | 'domain'>): string {
  return `/${person.domain === 'music' ? 'artist' : 'person'}/${person.slug}`;
}

export const KIND_LABEL: Record<MediaKind, string> = {
  film: 'Film',
  series: 'Series',
  season: 'Season',
  episode: 'Episode',
  album: 'Album',
  track: 'Track',
};

/** Card / artwork shape per kind. */
export function artworkShape(kind: MediaKind): 'poster' | 'square' | 'still' {
  if (kind === 'album' || kind === 'track') return 'square';
  if (kind === 'episode') return 'still';
  return 'poster';
}

/** How long to wait before a failed cover is asked for again (and again, a little longer). */
export const ARTWORK_RETRY_MS = 2500;

/**
 * How many more times a cover that failed to load is worth asking for. Album covers come from a
 * source that hands each picture over through two redirects to a storage server, which takes
 * three to eight seconds the first time, and the image proxy gives up on a fetch after seven. The
 * first look at an album can fail while a second one succeeds, so those are asked again before the
 * lettered placeholder takes over. A fast source that missed has nothing more to give.
 */
export function artworkRetries(src: string): number {
  let host: string;
  try {
    host = new URL(src).hostname;
  } catch {
    return 0;
  }
  return host === 'coverartarchive.org' || host === 'archive.org' || host.endsWith('.archive.org')
    ? 2
    : 0;
}

/** "2h 49m", "45m". */
export function formatRuntime(minutes: number | null): string | null {
  if (!minutes || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours}h${rest > 0 ? ` ${rest}m` : ''}` : `${rest}m`;
}

/** "4:44", "1:02:03". */
export function formatDuration(ms: number | null): string | null {
  if (!ms || ms <= 0) return null;
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const languages = new Intl.DisplayNames(['en'], { type: 'language' });
const regions = new Intl.DisplayNames(['en'], { type: 'region' });

export function languageName(code: string | null): string | null {
  if (!code) return null;
  try {
    return languages.of(code) ?? code;
  } catch {
    return code;
  }
}

export function countryName(code: string): string {
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
}

/** How a relation reads from the page being viewed. */
export function relationLabel(type: RelationType, direction: 'outgoing' | 'incoming'): string {
  const labels: Record<RelationType, [outgoing: string, incoming: string]> = {
    sequel_of: ['Sequel to', 'Sequel'],
    prequel_of: ['Prequel to', 'Prequel'],
    adaptation_of: ['Adapted from', 'Adaptation'],
    remake_of: ['Remake of', 'Remake'],
    spin_off_of: ['Spin-off of', 'Spin-off'],
    soundtrack_of: ['Soundtrack of', 'Soundtrack'],
    appears_on: ['Appears on', 'Features'],
    version_of: ['Version of', 'Other version'],
    related: ['Related', 'Related'],
  };
  return labels[type][direction === 'outgoing' ? 0 : 1];
}

export const ROLE_LABEL: Record<string, string> = {
  director: 'Directed by',
  creator: 'Created by',
  writer: 'Written by',
  cast: 'Cast',
  composer: 'Music',
  producer: 'Produced by',
  cinematographer: 'Cinematography',
  editor: 'Editing',
  artist: 'Artist',
  featured_artist: 'Featuring',
  songwriter: 'Songwriting',
  performer: 'Performers',
  studio: 'Studio',
};

/** Tab label for a person's filmography / discography by role. */
export const ROLE_TAB: Record<string, string> = {
  director: 'Directing',
  creator: 'Created',
  writer: 'Writing',
  cast: 'Acting',
  composer: 'Music',
  producer: 'Producing',
  cinematographer: 'Cinematography',
  editor: 'Editing',
  artist: 'Discography',
  featured_artist: 'Featured on',
  songwriter: 'Songwriting',
  performer: 'Performing',
  studio: 'Productions',
};

/** A small, stable index from a string (used to pick a placeholder tone). */
export function hashIndex(value: string, modulo: number): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(hash) % modulo;
}
