import type { ProviderHttpClient } from '../catalog-import/http';
import { comparable } from '../catalog-import/providers/itunes';
import type { SongLinkClient } from './songlink';
import type { SpotifyClient } from './spotify';

/** The music services an album or song is on, and a page that lists them all where there is one. */
export interface MusicLinks {
  pageUrl: string | null;
  platforms: Array<{ id: string; url: string }>;
}

export interface MusicTarget {
  type: 'album' | 'song';
  title: string;
  artist: string | null;
  /** The music store's id and address for it, when the import found them. */
  appleMusicId: string | null;
  appleMusicUrl: string | null;
  /** The album's barcode, or the song's ISRC: what finds exactly this work at a service. */
  barcode: string | null;
  isrc: string | null;
}

export interface MusicLinkResolver {
  /** Every direct link that could be found (maybe none). Throws only when every attempt failed. */
  links(target: MusicTarget): Promise<MusicLinks>;
}

interface DeezerResponse {
  data?: Array<{ title?: string; link?: string; artist?: { name?: string } }>;
}

/** A single thing by id; the service answers 200 with `error` for one it does not have. */
interface DeezerThing {
  link?: string;
  error?: unknown;
}

const isDeezer = (link: string | undefined): link is string =>
  !!link && link.startsWith('https://www.deezer.com/');

/** The service's page for exactly this work, by its barcode or ISRC. Null when it has none. */
export async function deezerByCode(
  http: ProviderHttpClient,
  target: MusicTarget,
): Promise<string | null> {
  const path =
    target.type === 'album' && target.barcode
      ? `/album/upc:${target.barcode}`
      : target.type === 'song' && target.isrc
        ? `/track/isrc:${target.isrc}`
        : null;
  if (!path) return null;
  const thing = await http.getJson<DeezerThing>(path);
  return !thing.error && isDeezer(thing.link) ? thing.link : null;
}

/** Search words with no quotes to break the query. */
const plain = (text: string) => text.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();

/** The service's own page for the album or song, found by artist and title; null when it has none. */
export async function deezerLink(
  http: ProviderHttpClient,
  target: MusicTarget,
): Promise<string | null> {
  const field = target.type === 'album' ? 'album' : 'track';
  const q = target.artist
    ? `artist:"${plain(target.artist)}" ${field}:"${plain(target.title)}"`
    : `${field}:"${plain(target.title)}"`;
  const response = await http.getJson<DeezerResponse>(`/search/${field}`, { q, limit: '8' });
  const title = comparable(target.title);
  const artist = comparable(target.artist ?? '');
  const hit = (response.data ?? []).find((entry) => {
    if (comparable(entry.title ?? '') !== title) return false;
    const by = comparable(entry.artist?.name ?? '');
    return artist === '' || by === artist || by.includes(artist) || artist.includes(by);
  });
  return isDeezer(hit?.link) ? hit.link : null;
}

/** An Apple Music address from the store's id, for works imported before the address was kept. */
function appleMusicUrl(target: MusicTarget): string | null {
  if (target.appleMusicUrl?.startsWith('https://')) return target.appleMusicUrl;
  return target.appleMusicId
    ? `https://music.apple.com/us/${target.type}/${target.appleMusicId}`
    : null;
}

/**
 * Where an album or song is, from what is free to ask: its address at the music store (known from
 * the import) and the streaming service's own search, and, where a key for the link lookup is
 * set, every service it knows. One failing source does not lose the others.
 */
export function createMusicLinkResolver({
  deezer,
  songLink,
  spotify = null,
}: {
  deezer: ProviderHttpClient | null;
  songLink: SongLinkClient | null;
  spotify?: SpotifyClient | null;
}): MusicLinkResolver {
  return {
    async links(target) {
      const found = new Map<string, string>();
      let pageUrl: string | null = null;

      const apple = appleMusicUrl(target);
      if (apple) found.set('appleMusic', apple);

      const attempts: Array<Promise<void>> = [];
      if (deezer) {
        attempts.push(
          // The exact work by its code, else the service's search for it.
          (async () =>
            (await deezerByCode(deezer, target)) ?? (await deezerLink(deezer, target)))().then(
            (url) => {
              if (url && !found.has('deezer')) found.set('deezer', url);
            },
          ),
        );
      }
      if (spotify) {
        attempts.push(
          spotify.find(target).then((url) => {
            if (url && !found.has('spotify')) found.set('spotify', url);
          }),
        );
      }
      if (songLink && target.appleMusicId) {
        attempts.push(
          songLink.links(target.type, target.appleMusicId).then((result) => {
            if (!result) return;
            pageUrl = result.pageUrl;
            // The lookup knows every service for the same entity: its links win.
            for (const platform of result.platforms) {
              found.set(platform.id === 'itunes' ? 'appleMusic' : platform.id, platform.url);
            }
          }),
        );
      }
      const settled = await Promise.allSettled(attempts);
      const failed = settled.filter((result) => result.status === 'rejected');
      if (failed.length > 0 && failed.length === settled.length && found.size === 0) {
        throw (failed[0] as PromiseRejectedResult).reason;
      }
      return {
        pageUrl,
        platforms: [...found.entries()].map(([id, url]) => ({ id, url })),
      };
    },
  };
}
