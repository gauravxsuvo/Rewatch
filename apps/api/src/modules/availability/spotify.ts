import { comparable } from '../catalog-import/providers/itunes';
import type { MusicTarget } from './music-links';

/** The streaming service's own page for an album or song. Needs an app of the owner's (client credentials). */
export interface SpotifyClient {
  /** The address of exactly this work, or null when the service has none. A failed ask throws. */
  find(target: MusicTarget): Promise<string | null>;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
}

interface Item {
  name?: string;
  artists?: Array<{ name?: string }>;
  external_urls?: { spotify?: string };
}

interface SearchResponse {
  albums?: { items?: Item[] };
  tracks?: { items?: Item[] };
}

const TIMEOUT_MS = 6_000;
/** A token is renewed a minute before it runs out. */
const SLACK_MS = 60_000;

const isSpotify = (link: string | undefined): link is string =>
  !!link && link.startsWith('https://open.spotify.com/');

/**
 * Looks a work up by its barcode or ISRC (exact), else by title and artist. The token comes from
 * the client-credentials flow (no sign-in; it only reads the public catalogue) and is kept until
 * it nearly expires. `fetchImpl` and `now` are for tests.
 */
export function createSpotifyClient({
  clientId,
  clientSecret,
  fetchImpl = fetch,
  now = Date.now,
}: {
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): SpotifyClient {
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.expiresAt > now()) return token.value;
    const response = await fetchImpl('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`spotify token: HTTP ${response.status}`);
    const body = (await response.json()) as TokenResponse;
    if (!body.access_token) throw new Error('spotify token: no token in the answer');
    token = {
      value: body.access_token,
      expiresAt: now() + (body.expires_in ?? 3600) * 1000 - SLACK_MS,
    };
    return token.value;
  }

  /** The first result for a query that passes `accept` (a search by a code is exact: anything it returns is the work). */
  async function search(
    type: 'album' | 'track',
    q: string,
    accept: (item: Item) => boolean,
  ): Promise<string | null> {
    const url = new URL('https://api.spotify.com/v1/search');
    url.searchParams.set('type', type);
    url.searchParams.set('q', q);
    url.searchParams.set('limit', '5');
    const response = await fetchImpl(url, {
      headers: { authorization: `Bearer ${await accessToken()}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 401) token = null;
    if (!response.ok) throw new Error(`spotify search: HTTP ${response.status}`);
    const body = (await response.json()) as SearchResponse;
    const items = (type === 'album' ? body.albums : body.tracks)?.items ?? [];
    const link = items.find((item) => accept(item))?.external_urls?.spotify;
    return isSpotify(link) ? link : null;
  }

  return {
    async find(target) {
      const type = target.type === 'album' ? 'album' : 'track';
      const code = target.type === 'album' ? target.barcode : target.isrc;
      if (code) {
        const exact = await search(
          type,
          `${target.type === 'album' ? 'upc' : 'isrc'}:${code}`,
          () => true,
        );
        if (exact) return exact;
      }
      if (!target.artist) return null;
      const words = (text: string) => text.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
      const title = comparable(target.title);
      const artist = comparable(target.artist);
      // By name the search is fuzzy: only a result with the same title and artist is the work.
      return search(
        type,
        `${type}:"${words(target.title)}" artist:"${words(target.artist)}"`,
        (item) => {
          if (comparable(item.name ?? '') !== title) return false;
          const by = comparable(item.artists?.[0]?.name ?? '');
          return by === artist || by.includes(artist) || artist.includes(by);
        },
      );
    },
  };
}
