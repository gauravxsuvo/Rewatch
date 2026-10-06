import type { ProviderHttpClient } from '../catalog-import/http';
import { ProviderError } from '../catalog-import/types';

/** The music services an album or song is on, from one store id (an Odesli / Songlink lookup). */
export interface SongLinks {
  pageUrl: string | null;
  platforms: Array<{ id: string; url: string }>;
}

export interface SongLinkClient {
  /** `null` when the service does not know the album or song. A failed ask throws. */
  links(type: 'album' | 'song', appleMusicId: string): Promise<SongLinks | null>;
}

interface SongLinkResponse {
  pageUrl?: string;
  linksByPlatform?: Record<string, { url?: string }>;
}

export function createSongLinkClient(http: ProviderHttpClient): SongLinkClient {
  return {
    async links(type, id) {
      try {
        const response = await http.getJson<SongLinkResponse>('/v1-alpha.1/links', {
          platform: 'itunes',
          type,
          id,
          userCountry: 'US',
        });
        const platforms = Object.entries(response.linksByPlatform ?? {}).flatMap(
          ([platform, entry]) =>
            entry.url && /^https:\/\//.test(entry.url) ? [{ id: platform, url: entry.url }] : [],
        );
        return { pageUrl: response.pageUrl ?? null, platforms };
      } catch (error) {
        if (error instanceof ProviderError && error.reason === 'not_found') return null;
        throw error;
      }
    },
  };
}
