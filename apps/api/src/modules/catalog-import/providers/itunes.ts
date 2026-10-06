import { fold } from '../../search/query';
import { ProviderError, type NormalizedMedia } from '../types';
import type { ProviderHttpClient } from '../http';

/**
 * What an album's lyrics are marked as, and where it is on Apple Music, from the store's public
 * search. MusicBrainz knows neither. This only adds to a work MusicBrainz described (a failure
 * is ignored: the album is imported without it) and never decides what the work is.
 */

interface ItunesResult {
  wrapperType?: string;
  collectionId?: number;
  collectionName?: string;
  artistName?: string;
  trackCount?: number;
  collectionExplicitness?: string;
  collectionViewUrl?: string;
  trackViewUrl?: string;
  trackId?: number;
  trackName?: string;
  trackNumber?: number;
  discNumber?: number;
  trackExplicitness?: string;
}

interface ItunesResponse {
  results?: ItunesResult[];
}

/** An album enrichment: what to add to a normalised album. */
export type AlbumEnricher = (album: NormalizedMedia) => Promise<NormalizedMedia>;

/** A title as people compare it: no accents or case, no bracketed edition, no " - Remastered" tail. */
export function comparable(text: string): string {
  return fold(text)
    .replace(/[([].*?[)\]]/g, ' ')
    .replace(/\s+-\s+.*$/, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function primaryArtist(album: NormalizedMedia): string {
  const credit = album.credits.find((entry) => entry.role === 'artist' && entry.isPrimary);
  return credit?.person.name ?? '';
}

/** The store's album that is this album: the same title and artist, the closest in track count. */
export function pickCollection(
  album: NormalizedMedia,
  results: ItunesResult[],
): ItunesResult | null {
  const title = comparable(album.title);
  const artist = comparable(primaryArtist(album));
  const tracks = album.children.length;
  const matches = results.filter((result) => {
    if (result.wrapperType !== 'collection' || !result.collectionId) return false;
    if (comparable(result.collectionName ?? '') !== title) return false;
    const by = comparable(result.artistName ?? '');
    return artist === '' || by === artist || by.includes(artist) || artist.includes(by);
  });
  matches.sort(
    (a, b) =>
      Math.abs((a.trackCount ?? tracks) - tracks) - Math.abs((b.trackCount ?? tracks) - tracks),
  );
  return matches[0] ?? null;
}

const isExplicit = (value: string | undefined) => value === 'explicit';

/** The store's own address for a work, only if it is one of its pages. */
const storeUrl = (value: string | undefined) =>
  value && /^https:\/\/(music|itunes)\.apple\.com\//.test(value) ? value : undefined;

/** Adds the lyrics marking (album and tracks) and the store ids to an album, from the store's answer. */
export function applyCollection(
  album: NormalizedMedia,
  collection: ItunesResult,
  tracks: ItunesResult[],
): NormalizedMedia {
  const songs = tracks.filter((track) => track.trackId);
  const byPosition = new Map(
    songs.map((song) => [`${song.discNumber ?? 1}:${song.trackNumber ?? 0}`, song]),
  );
  const byTitle = new Map(songs.map((song) => [comparable(song.trackName ?? ''), song]));
  // The same tracklist: positions can be trusted; otherwise only a track with the same title matches.
  const sameList = songs.length === album.children.length;
  let anyExplicit = false;
  const children = album.children.map((child) => {
    const song =
      (sameList ? byPosition.get(`${child.discNumber ?? 1}:${child.position ?? 0}`) : undefined) ??
      byTitle.get(comparable(child.title));
    if (!song) return child;
    const explicit = isExplicit(song.trackExplicitness);
    anyExplicit ||= explicit;
    return {
      ...child,
      explicit,
      attributes: {
        ...child.attributes,
        appleMusicId: String(song.trackId),
        ...(storeUrl(song.trackViewUrl) ? { appleMusicUrl: storeUrl(song.trackViewUrl)! } : {}),
      },
    };
  });
  return {
    ...album,
    children,
    explicit: anyExplicit || isExplicit(collection.collectionExplicitness),
    attributes: {
      ...album.attributes,
      appleMusicId: String(collection.collectionId),
      ...(storeUrl(collection.collectionViewUrl)
        ? { appleMusicUrl: storeUrl(collection.collectionViewUrl)! }
        : {}),
    },
  };
}

/**
 * The enrichment for MusicBrainz albums. Two asks, the album and then its songs; a miss or a
 * failed ask leaves the album as MusicBrainz described it.
 */
export function createItunesEnricher(http: ProviderHttpClient): AlbumEnricher {
  return async (album) => {
    const artist = primaryArtist(album);
    try {
      const found = await http.getJson<ItunesResponse>('/search', {
        term: `${artist} ${album.title}`.trim(),
        media: 'music',
        entity: 'album',
        limit: '10',
        country: 'US',
      });
      const collection = pickCollection(album, found.results ?? []);
      if (!collection) return album;
      const songs = await http.getJson<ItunesResponse>('/lookup', {
        id: String(collection.collectionId),
        entity: 'song',
        country: 'US',
      });
      return applyCollection(album, collection, songs.results ?? []);
    } catch (error) {
      if (error instanceof ProviderError) return album;
      throw error;
    }
  };
}
