import type { ExternalLink, MediaSummary } from '@rewatch/contracts';
import type { BylineCreditRow, SummaryRow } from './repository';

const LINKS: Record<string, { label: string; url: (id: string) => string }> = {
  imdb: { label: 'IMDb', url: (id) => `https://www.imdb.com/title/${id}/` },
  'tmdb:movie': { label: 'TMDB', url: (id) => `https://www.themoviedb.org/movie/${id}` },
  'tmdb:tv': { label: 'TMDB', url: (id) => `https://www.themoviedb.org/tv/${id}` },
  'tmdb:person': { label: 'TMDB', url: (id) => `https://www.themoviedb.org/person/${id}` },
  anilist: { label: 'AniList', url: (id) => `https://anilist.co/anime/${id}` },
  'anilist:staff': { label: 'AniList', url: (id) => `https://anilist.co/staff/${id}` },
  'anilist:studio': { label: 'AniList', url: (id) => `https://anilist.co/studio/${id}` },
  mal: { label: 'MyAnimeList', url: (id) => `https://myanimelist.net/anime/${id}` },
  'musicbrainz:release-group': {
    label: 'MusicBrainz',
    url: (id) => `https://musicbrainz.org/release-group/${id}`,
  },
  'musicbrainz:artist': {
    label: 'MusicBrainz',
    url: (id) => `https://musicbrainz.org/artist/${id}`,
  },
  'musicbrainz:track': { label: 'MusicBrainz', url: (id) => `https://musicbrainz.org/track/${id}` },
};

/** Public pages for known ids; internal namespaces (fixture, seasons…) have none. */
export function toExternalLinks(
  rows: Array<{ namespace: string; external_id: string }>,
): ExternalLink[] {
  const seen = new Set<string>();
  return rows.flatMap(({ namespace, external_id }) => {
    const link = LINKS[namespace];
    if (!link) return [];
    const url = link.url(encodeURIComponent(external_id));
    if (seen.has(url)) return [];
    seen.add(url);
    return [{ provider: namespace, label: link.label, url }];
  });
}

const BYLINE_ROLE_RANK = { artist: 0, creator: 1, director: 2 } as Record<string, number>;
const BYLINE_NAMES = 2;

/**
 * "Denis Villeneuve", "Radiohead", "Frank Ocean, …": the most defining credit
 * of an item, its own primary artists / creators / directors, else those of its
 * top-level ancestor (an episode takes the series' creators).
 */
export function bylineFor(row: SummaryRow, credits: Map<string, BylineCreditRow[]>): string | null {
  const own = credits.get(row.id) ?? [];
  const pool = own.length > 0 ? own : row.root_id ? (credits.get(row.root_id) ?? []) : [];
  if (pool.length === 0) return null;
  const bestRank = Math.min(...pool.map((credit) => BYLINE_ROLE_RANK[credit.role] ?? 9));
  const names: string[] = [];
  const people = new Set<string>();
  for (const credit of pool
    .filter((c) => (BYLINE_ROLE_RANK[c.role] ?? 9) === bestRank)
    .sort((a, b) => a.position - b.position)) {
    if (people.has(credit.person_id)) continue;
    people.add(credit.person_id);
    names.push(credit.name);
    if (names.length === BYLINE_NAMES) break;
  }
  return names.join(', ');
}

export function toSummary(row: SummaryRow, byline: string | null): MediaSummary {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    releaseDate: row.release_date,
    releaseYear: row.release_year,
    posterUrl: row.poster_url,
    position: row.position,
    byline,
    address: { kind: row.address_kind, slug: row.address_slug, path: row.address_path },
    // Lyrics are a fact of music only: other kinds do not carry the key at all.
    ...(row.kind === 'album' || row.kind === 'track' ? { explicit: row.explicit ?? null } : {}),
  };
}
