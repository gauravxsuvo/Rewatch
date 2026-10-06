import type { CatalogProvider } from '@rewatch/contracts';
import type { CatalogConfig } from '../../config/env';
import type { DbExecutor } from '../../db/client';
import { ProviderHttpClient, type FetchRecord } from './http';
import { AniListProvider } from './providers/anilist';
import { FixtureProvider } from './providers/fixture';
import { createItunesEnricher } from './providers/itunes';
import { MusicBrainzProvider } from './providers/musicbrainz';
import { TmdbProvider } from './providers/tmdb';
import { catalogImportRepository } from './repository';
import type { MediaProvider } from './types';

export type ProviderRegistry = Map<CatalogProvider, MediaProvider>;

/**
 * Builds the enabled providers (`CATALOG_PROVIDERS`). Rates follow each
 * provider's published limits with headroom: TMDB ~50 req/s, AniList 90/min,
 * MusicBrainz 1 req/s (and a meaningful User-Agent, or it blocks you).
 */
export function createProviderRegistry(config: CatalogConfig, db: DbExecutor): ProviderRegistry {
  const record = (entry: FetchRecord) => catalogImportRepository.recordFetch(db, entry);
  const registry: ProviderRegistry = new Map();
  for (const id of config.providers) {
    switch (id) {
      case 'fixture':
        registry.set(id, new FixtureProvider());
        break;
      case 'tmdb': {
        const key = config.tmdbApiKey!;
        // v4 read-access tokens are JWTs (sent as Bearer); v3 keys go in the query.
        const bearer = key.includes('.');
        registry.set(
          id,
          new TmdbProvider(
            new ProviderHttpClient({
              provider: id,
              baseUrl: 'https://api.themoviedb.org',
              headers: bearer ? { authorization: `Bearer ${key}` } : {},
              secretParams: bearer ? {} : { api_key: key },
              ratePerSecond: 20,
              burst: 10,
              record,
            }),
          ),
        );
        break;
      }
      case 'anilist':
        registry.set(
          id,
          new AniListProvider(
            new ProviderHttpClient({
              provider: id,
              baseUrl: 'https://graphql.anilist.co',
              ratePerSecond: 0.5,
              burst: 5,
              record,
            }),
          ),
        );
        break;
      case 'musicbrainz':
        registry.set(
          id,
          new MusicBrainzProvider(
            new ProviderHttpClient({
              provider: id,
              baseUrl: 'https://musicbrainz.org',
              headers: { 'user-agent': config.musicBrainzUserAgent! },
              ratePerSecond: 1,
              burst: 1,
              record,
            }),
            // Lyrics marking and store ids come from the music store's public search (about
            // 20 asks a minute are allowed; an album takes two). Off with CATALOG_MUSIC_ENRICH=false.
            config.musicEnrichment === false
              ? undefined
              : createItunesEnricher(
                  new ProviderHttpClient({
                    provider: 'itunes',
                    baseUrl: 'https://itunes.apple.com',
                    ratePerSecond: 0.3,
                    burst: 2,
                    timeoutMs: 8_000,
                    retries: 1,
                    record,
                  }),
                ),
          ),
        );
        break;
    }
  }
  return registry;
}
