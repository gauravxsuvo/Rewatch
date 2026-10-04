import type { MediaKind, MediaSummary } from '@rewatch/contracts';

/**
 * Pure helpers for reviews and comments (labels, excerpts, links), kept apart
 * from components so the wording rules are unit-tested.
 */

/** URL of a review page: `/@ada/review/<id>`. */
export function reviewHref(username: string, reviewId: string): string {
  return `/@${username}/review/${reviewId}`;
}

const WHOLE: Record<MediaKind, string> = {
  film: 'the whole film',
  series: 'the whole series',
  season: 'the whole season',
  episode: 'the episode',
  album: 'the whole album',
  track: 'the track',
};

/**
 * How far a review's spoilers reach: "through S2E4", "through season 2",
 * "through special 1", or the whole work when no scope is set.
 */
export function spoilerScope(through: MediaSummary | null, work: { kind: MediaKind }): string {
  if (!through) return WHOLE[work.kind];
  const [season, episode] = through.address.path;
  if (through.kind === 'episode' && season !== undefined && episode !== undefined) {
    return season === 0 ? `through special ${episode}` : `through S${season}E${episode}`;
  }
  if (through.kind === 'season' && season !== undefined) {
    return season === 0 ? 'through the specials' : `through season ${season}`;
  }
  return `through ${through.title}`;
}

/** The first `max` characters, cut at a word boundary. */
export function excerpt(text: string, max = 320): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const cut = text.slice(0, max);
  const space = cut.search(/\s\S*$/);
  const head = space > max * 0.6 ? cut.slice(0, space) : cut;
  return { text: `${head.trimEnd()}…`, truncated: true };
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
}

/** What a reply to a reply starts with, so it reads in context (replies stay one level deep). */
export function replyPrefix(username: string): string {
  return `@${username} `;
}
