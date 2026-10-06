import type { Platform } from '@rewatch/contracts';

/**
 * The music services shown for an album or song, in the order shown. `keys` are the names the link
 * lookup uses for the service; `search` opens a search for the work on it, for when there is no
 * direct link.
 */
const PLATFORMS: ReadonlyArray<{
  id: string;
  name: string;
  keys: readonly string[];
  search: (query: string) => string;
}> = [
  {
    id: 'spotify',
    name: 'Spotify',
    keys: ['spotify'],
    search: (q) => `https://open.spotify.com/search/${encodeURIComponent(q)}`,
  },
  {
    id: 'appleMusic',
    name: 'Apple Music',
    keys: ['appleMusic', 'itunes'],
    search: (q) => `https://music.apple.com/search?term=${encodeURIComponent(q)}`,
  },
  {
    id: 'youtubeMusic',
    name: 'YouTube Music',
    keys: ['youtubeMusic'],
    search: (q) => `https://music.youtube.com/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'deezer',
    name: 'Deezer',
    keys: ['deezer'],
    search: (q) => `https://www.deezer.com/search/${encodeURIComponent(q)}`,
  },
  {
    id: 'tidal',
    name: 'Tidal',
    keys: ['tidal'],
    search: (q) => `https://tidal.com/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'amazonMusic',
    name: 'Amazon Music',
    keys: ['amazonMusic'],
    search: (q) => `https://music.amazon.com/search/${encodeURIComponent(q)}`,
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    keys: ['soundcloud'],
    search: (q) => `https://soundcloud.com/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'pandora',
    name: 'Pandora',
    keys: ['pandora'],
    search: (q) => `https://www.pandora.com/search/${encodeURIComponent(q)}/all`,
  },
  {
    id: 'youtube',
    name: 'YouTube',
    keys: ['youtube'],
    search: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
  },
];

/** The services everybody knows: each is always offered, as a search when there is no direct link. */
const MAIN = new Set(['spotify', 'appleMusic', 'youtubeMusic', 'deezer', 'tidal', 'amazonMusic']);

/**
 * The platforms for a work: those the lookup found a direct link on, then a search link for each
 * of the main services it did not (so the list is never empty and always honest about which is which).
 */
export function platformsFor(
  found: ReadonlyArray<{ id: string; url: string }>,
  query: string,
): Platform[] {
  const byKey = new Map(found.map((entry) => [entry.id, entry.url]));
  const direct: Platform[] = [];
  const searched: Platform[] = [];
  for (const platform of PLATFORMS) {
    const key = platform.keys.find((candidate) => byKey.has(candidate));
    if (key)
      direct.push({ id: platform.id, name: platform.name, url: byKey.get(key)!, direct: true });
    else if (MAIN.has(platform.id)) {
      searched.push({
        id: platform.id,
        name: platform.name,
        url: platform.search(query),
        direct: false,
      });
    }
  }
  return [...direct, ...searched];
}
