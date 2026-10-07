import type { Availability, OfferGroup, OfferType, Platform } from '@rewatch/contracts';
import type { DbExecutor } from '../../db/client';
import { badRequest, notFound } from '../../lib/errors';
import type { ProviderRegistry } from '../catalog-import/registry';
import type { StreamingLink, WatchProviders } from '../catalog-import/types';
import { platformsFor } from './platforms';
import { watchLink } from './watch-links';
import type { MusicLinkResolver, MusicLinks } from './music-links';
import { availabilityRepository as repo } from './repository';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Streaming moves quickly (a title arrives or leaves a service): a day is as old as it should get. */
const WATCH_TTL_MS = DAY_MS;
/** Where an album is does not change: two weeks. */
const LISTEN_TTL_MS = 14 * DAY_MS;
/** After a failed ask, nothing is asked again for this long (a page view must not be a retry loop). */
const FAILED_TTL_MS = 10 * 60_000;
const TMDB_LOGO_BASE = 'https://image.tmdb.org/t/p/w92';
/** The offer types in the order a viewer wants them: what is already paid for, then free, then to pay. */
const OFFER_ORDER: readonly OfferType[] = ['stream', 'free', 'rent', 'buy'];

/** What the sources are asked, behind one interface so tests (and a source that is off) stand in. */
export interface AvailabilitySources {
  /** Null when no source here knows where films and series can be watched. */
  watchProviders: ((kind: 'film' | 'series', tmdbId: string) => Promise<WatchProviders>) | null;
  streamingLinks: ((anilistId: string) => Promise<StreamingLink[]>) | null;
  musicLinks: MusicLinkResolver | null;
}

/** The sources the enabled providers offer. */
export function createAvailabilitySources(
  providers: ProviderRegistry,
  musicLinks: MusicLinkResolver | null,
): AvailabilitySources {
  const tmdb = providers.get('tmdb');
  const anilist = providers.get('anilist');
  return {
    watchProviders: tmdb?.fetchWatchProviders
      ? (kind, id) => tmdb.fetchWatchProviders!(kind, id)
      : null,
    streamingLinks: anilist?.fetchStreamingLinks
      ? (id) => anilist.fetchStreamingLinks!('series', id)
      : null,
    musicLinks,
  };
}

type Payload =
  | { kind: 'watch'; countries: WatchProviders }
  | { kind: 'anime'; links: StreamingLink[] }
  | { kind: 'listen'; links: MusicLinks | null };

const empty = (mode: Availability['mode']): Availability => ({
  mode,
  country: null,
  countries: [],
  offers: [],
  link: null,
  platforms: [],
  checkedAt: null,
});

const logo = (path: string | null) => (path ? `${TMDB_LOGO_BASE}${path}` : null);

/** One country's offers from the source's answer, in the order a viewer wants them. */
function fromCountries(
  countries: WatchProviders,
  requested: string | undefined,
  work: { title: string; year: number | null },
): Availability {
  const known = Object.keys(countries).sort();
  const country = requested ?? (countries.US ? 'US' : (known[0] ?? null));
  const here = country ? countries[country] : undefined;
  const offers: OfferGroup[] = here
    ? OFFER_ORDER.flatMap((type) =>
        here[type].length > 0
          ? [
              {
                type,
                providers: here[type].map((provider) => ({
                  id: provider.id,
                  name: provider.name,
                  logoUrl: logo(provider.logoPath),
                  // The service itself (its search for the title where it takes one), never the
                  // source's own page: a service this does not know has no link.
                  url: watchLink(provider.name, work.title, work.year, country),
                })),
              },
            ]
          : [],
      )
    : [];
  return {
    ...empty('watch'),
    country,
    countries: known,
    offers,
    link: here?.link ?? null,
  };
}

function fromAnimeLinks(links: StreamingLink[]): Availability {
  if (links.length === 0) return empty('watch');
  return {
    ...empty('watch'),
    offers: [
      {
        type: 'stream',
        providers: links.map((link) => ({
          id: link.site.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          name: link.site,
          logoUrl: link.icon,
          url: link.url,
        })),
      },
    ],
  };
}

export function createAvailabilityService({
  db,
  sources,
  now = () => new Date(),
}: {
  db: DbExecutor;
  sources: AvailabilitySources;
  now?: () => Date;
}) {
  /**
   * The source's answer for a work: the cached one while it is fresh, else ask. A source that
   * fails serves what was cached before (however old), or nothing, and is left alone for a few minutes.
   */
  async function answer(
    mediaId: string,
    source: 'tmdb' | 'anilist' | 'music',
    ttlMs: number,
    ask: () => Promise<Payload>,
    none: Payload,
  ): Promise<{ payload: Payload; checkedAt: Date | null }> {
    const stored = await repo.cached(db, mediaId);
    const same = stored && stored.source === source ? stored : undefined;
    if (same && same.expiresAt > now()) {
      return { payload: same.payload as Payload, checkedAt: same.fetchedAt };
    }
    try {
      const payload = await ask();
      await repo.save(db, mediaId, source, payload, new Date(now().getTime() + ttlMs));
      return { payload, checkedAt: now() };
    } catch {
      const fallback = same ? (same.payload as Payload) : none;
      await repo.save(db, mediaId, source, fallback, new Date(now().getTime() + FAILED_TTL_MS));
      return { payload: fallback, checkedAt: same?.fetchedAt ?? null };
    }
  }

  async function watch(
    workId: string,
    ids: Array<{ namespace: string; id: string }>,
    kind: 'film' | 'series',
    country: string | undefined,
    work: { title: string; year: number | null },
  ): Promise<Availability> {
    const tmdb = ids.find((ref) => ref.namespace === (kind === 'film' ? 'tmdb:movie' : 'tmdb:tv'));
    const anilist = ids.find((ref) => ref.namespace === 'anilist');
    const askTmdb = sources.watchProviders;
    const askAnilist = sources.streamingLinks;
    if (tmdb && askTmdb) {
      const { payload, checkedAt } = await answer(
        workId,
        'tmdb',
        WATCH_TTL_MS,
        async () => ({ kind: 'watch', countries: await askTmdb(kind, tmdb.id) }),
        { kind: 'watch', countries: {} },
      );
      const countries = payload.kind === 'watch' ? payload.countries : {};
      return {
        ...fromCountries(countries, country, work),
        checkedAt: checkedAt?.toISOString() ?? null,
      };
    }
    if (anilist && askAnilist) {
      const { payload, checkedAt } = await answer(
        workId,
        'anilist',
        WATCH_TTL_MS,
        async () => ({ kind: 'anime', links: await askAnilist(anilist.id) }),
        { kind: 'anime', links: [] },
      );
      const links = payload.kind === 'anime' ? payload.links : [];
      return { ...fromAnimeLinks(links), checkedAt: checkedAt?.toISOString() ?? null };
    }
    return empty('watch');
  }

  async function listen(target: {
    id: string;
    kind: string;
    title: string;
    attributes: Record<string, unknown>;
  }): Promise<Availability> {
    const artists = await repo.artistNames(db, target.id);
    const query = [artists[0], target.title].filter(Boolean).join(' ');
    const text = (key: string) =>
      typeof target.attributes[key] === 'string' ? (target.attributes[key] as string) : null;
    let found: MusicLinks | null = null;
    let checkedAt: Date | null = null;
    const resolver = sources.musicLinks;
    if (resolver) {
      const result = await answer(
        target.id,
        'music',
        LISTEN_TTL_MS,
        async () => ({
          kind: 'listen',
          links: await resolver.links({
            type: target.kind === 'track' ? 'song' : 'album',
            title: target.title,
            artist: artists[0] ?? null,
            appleMusicId: text('appleMusicId'),
            appleMusicUrl: text('appleMusicUrl'),
            barcode: text('barcode'),
            isrc: text('isrc'),
          }),
        }),
        { kind: 'listen', links: null },
      );
      found = result.payload.kind === 'listen' ? result.payload.links : null;
      checkedAt = result.checkedAt;
    }
    const platforms: Platform[] = platformsFor(found?.platforms ?? [], query);
    return {
      ...empty('listen'),
      platforms,
      link: found?.pageUrl ?? null,
      checkedAt: checkedAt?.toISOString() ?? null,
    };
  }

  return {
    /**
     * Where a film or series can be watched (in a country) or an album or song heard. Seasons and
     * episodes answer for their series. Sources are asked when a page asks, at most once a day for
     * one work; what they said is kept (`media_availability`).
     */
    async get(id: string, country?: string): Promise<Availability> {
      let target = await repo.target(db, id);
      if (target?.mergedIntoId) target = await repo.target(db, target.mergedIntoId);
      if (!target || target.isAdult) throw notFound('No such media');
      switch (target.kind) {
        case 'film':
        case 'series':
        case 'season':
        case 'episode': {
          const rootId = target.rootId ?? target.id;
          const root = rootId === target.id ? target : await repo.target(db, rootId);
          if (!root || root.isAdult) throw notFound('No such media');
          if (root.kind !== 'film' && root.kind !== 'series') return empty('watch');
          return watch(root.id, await repo.externalIds(db, root.id), root.kind, country, {
            title: root.title,
            year: root.releaseYear,
          });
        }
        case 'album':
        case 'track':
          return listen(target);
        default:
          throw badRequest('Nothing to watch or hear here');
      }
    },

    /** Forgets answers nobody has asked for in a month. */
    async prune(): Promise<number> {
      return repo.prune(db, 30);
    },
  };
}

export type AvailabilityService = ReturnType<typeof createAvailabilityService>;
