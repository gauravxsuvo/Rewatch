import type { ImportableKind } from '@rewatch/contracts';
import { mapMusicBrainzGenres, unique } from '../genre-map';
import type { ProviderHttpClient } from '../http';
import { countryCodes, languageFromIso3, parseDate, positiveInt, shortText } from '../normalize';
import type { AlbumEnricher } from './itunes';
import {
  ProviderError,
  type MediaProvider,
  type NormalizedCredit,
  type NormalizedMedia,
  type NormalizedPerson,
  type ProviderHit,
} from '../types';

interface MbArtistCredit {
  name: string;
  joinphrase?: string;
  artist: {
    id: string;
    name: string;
    'sort-name'?: string;
    type?: string | null;
    country?: string | null;
  };
}

export interface MbReleaseGroup {
  id: string;
  title: string;
  'first-release-date'?: string;
  'primary-type'?: string | null;
  'secondary-types'?: string[];
  'artist-credit'?: MbArtistCredit[];
  releases?: Array<{ id: string; status?: string | null; date?: string | null }>;
  genres?: Array<{ name: string; count?: number }>;
}

export interface MbRelease {
  id: string;
  /** The barcode (UPC or EAN) the release is sold under: how a service finds the same album. */
  barcode?: string | null;
  /** The language the release is sung or written in (ISO 639-3), when it says. */
  'text-representation'?: { language?: string | null };
  media?: Array<{
    position: number;
    tracks?: Array<{
      id: string;
      position: number;
      title: string;
      length?: number | null;
      recording?: {
        id: string;
        title?: string;
        length?: number | null;
        /** The recording's ISRC codes: how a service finds the same song. */
        isrcs?: string[];
        'artist-credit'?: MbArtistCredit[];
      };
      'artist-credit'?: MbArtistCredit[];
    }>;
  }>;
}

const FORMATS: Record<string, string> = {
  EP: 'ep',
  Single: 'single',
  Soundtrack: 'soundtrack',
  Live: 'live',
  Compilation: 'compilation',
};

/** The first well-formed ISRC of a recording, as the song's attribute. */
function isrcOf(isrcs: string[] | undefined): { isrc: string } | undefined {
  const isrc = (isrcs ?? []).find((code) => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(code));
  return isrc ? { isrc } : undefined;
}

function artist(credit: MbArtistCredit): NormalizedPerson {
  return {
    kind:
      credit.artist.type === 'Group' ||
      credit.artist.type === 'Orchestra' ||
      credit.artist.type === 'Choir'
        ? 'group'
        : 'person',
    name: credit.artist.name,
    sortName: shortText(credit.artist['sort-name'], 300),
    country: countryCodes([credit.artist.country])[0] ?? null,
    externalIds: [{ namespace: 'musicbrainz:artist', id: credit.artist.id }],
  };
}

/**
 * "A feat. B & C": artists before a "feat." join phrase are primary artists,
 * those after it are featured.
 */
export function normalizeArtistCredits(credits: MbArtistCredit[] | undefined): NormalizedCredit[] {
  let featured = false;
  return (credits ?? []).map((credit, index) => {
    const result: NormalizedCredit = {
      person: artist(credit),
      role: featured ? 'featured_artist' : 'artist',
      isPrimary: !featured,
      position: index,
    };
    if (/\b(feat|ft|featuring)\b\.?/i.test(credit.joinphrase ?? '')) featured = true;
    return result;
  });
}

/** The release whose tracklist represents the group: earliest official one. */
export function pickRelease(group: MbReleaseGroup): string | undefined {
  const releases = (group.releases ?? []).slice();
  const official = releases.filter((release) => release.status === 'Official');
  const pool = official.length > 0 ? official : releases;
  pool.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  return pool[0]?.id;
}

export function normalizeMusicBrainz(
  group: MbReleaseGroup,
  release: MbRelease | null,
): NormalizedMedia {
  const released = parseDate(group['first-release-date']);
  const language = languageFromIso3(release?.['text-representation']?.language);
  const albumCredits = normalizeArtistCredits(group['artist-credit']);
  const albumType = group['primary-type'] ?? null;
  const formats = [albumType, ...(group['secondary-types'] ?? [])]
    .map((type) => (type ? FORMATS[type] : undefined))
    .filter((slug): slug is string => !!slug);

  // A track has no cover of its own: it carries its album's, so a song looks right on its own page,
  // in a diary and in a list.
  const posterUrl = `https://coverartarchive.org/release-group/${group.id}/front-500`;
  const discs = release?.media ?? [];
  const multiDisc = discs.length > 1;
  const children = discs.flatMap((disc) =>
    (disc.tracks ?? []).map<NormalizedMedia>((track) => ({
      kind: 'track',
      externalIds: [{ namespace: 'musicbrainz:track', id: track.id }],
      position: track.position,
      discNumber: multiDisc ? disc.position : null,
      title:
        shortText(track.title) ?? shortText(track.recording?.title) ?? `Track ${track.position}`,
      releaseDate: released.date,
      releaseYear: released.year,
      originalLanguage: language,
      posterUrl,
      durationMs: positiveInt(track.length ?? track.recording?.length),
      attributes: isrcOf(track.recording?.isrcs),
      genres: [],
      credits: normalizeArtistCredits(
        track['artist-credit'] ?? track.recording?.['artist-credit'] ?? group['artist-credit'],
      ),
      children: [],
      relations: [],
    })),
  );

  return {
    kind: 'album',
    externalIds: [{ namespace: 'musicbrainz:release-group', id: group.id }],
    title: group.title,
    releaseDate: released.date,
    releaseYear: released.year,
    status: 'released',
    originalLanguage: language,
    posterUrl,
    attributes: {
      ...(albumType ? { albumType } : {}),
      ...(/^\d{8,14}$/.test(release?.barcode ?? '') ? { barcode: release!.barcode! } : {}),
    },
    genres: unique([...mapMusicBrainzGenres(group.genres ?? []), ...formats]),
    credits: albumCredits,
    children,
    relations: [],
  };
}

/** Search syntax characters are dropped, not escaped: a name is only words. */
function luceneWords(query: string): string {
  return query
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 100);
}

/** A query as lower-case words (so none is read as the operators AND, OR and NOT), at most this many. */
const MAX_WORDS = 8;
function wordList(query: string): string[] {
  return luceneWords(query).toLowerCase().split(' ').filter(Boolean).slice(0, MAX_WORDS);
}

/**
 * Every word is in the song's title or in the artist's name, so "karma police radiohead" finds
 * the song by the band. The status and type are the release's: a recording that only lives on
 * bootlegs and singles is not what a search for a song is after.
 */
export function songQuery(words: string[]): string {
  const each = words.map((word) => `(recording:${word} OR artist:${word})`);
  return `${each.join(' AND ')} AND status:official AND primarytype:album`;
}

/** Albums that are not the artist's records: concert recordings, remixes, demos and spoken word. */
const NOT_THEIR_RECORDS =
  'NOT secondarytype:(live OR remix OR demo OR "dj-mix" OR "mixtape/street" OR interview OR spokenword OR audiobook OR "audio drama" OR "field recording")';

/** The albums whose artist credit has every word. */
export function artistQuery(words: string[]): string {
  return `artist:(${words.join(' AND ')}) AND primarytype:album AND ${NOT_THEIR_RECORDS}`;
}

/**
 * An artist's albums as a discography: the albums, then the compilations, soundtracks and the
 * like, each oldest first. MusicBrainz answers in no order that means anything here.
 */
export function normalizeMusicBrainzArtistAlbums(
  groups: MbReleaseGroup[],
  limit: number,
): ProviderHit[] {
  const kindRank = (group: MbReleaseGroup) =>
    (group['secondary-types'] ?? []).length === 0 ? 0 : 1;
  const dated = (group: MbReleaseGroup) => group['first-release-date'] || '9999';
  const ordered = groups
    .slice()
    .sort((a, b) => kindRank(a) - kindRank(b) || dated(a).localeCompare(dated(b)));
  return normalizeMusicBrainzSearch(ordered, limit);
}

export function normalizeMusicBrainzSearch(groups: MbReleaseGroup[], limit: number): ProviderHit[] {
  return groups
    .filter((group) => group.id && (group['primary-type'] ?? 'Album') === 'Album')
    .flatMap<ProviderHit>((group) => {
      const title = shortText(group.title);
      if (!title) return [];
      const names = (group['artist-credit'] ?? []).map(
        (credit) => `${credit.name}${credit.joinphrase ?? ''}`,
      );
      return [
        {
          kind: 'album',
          externalId: group.id,
          title,
          year: parseDate(group['first-release-date']).year,
          // The Cover Art Archive answers 404 for a release group without art: the card falls back to a placeholder.
          posterUrl: `https://coverartarchive.org/release-group/${group.id}/front-250`,
          byline: shortText(names.join('').trim(), 300),
          overview: null,
        },
      ];
    })
    .slice(0, limit);
}

export interface MbRecording {
  id: string;
  title: string;
  /** When the recording first came out, on any release. */
  'first-release-date'?: string;
  'artist-credit'?: MbArtistCredit[];
  releases?: Array<{
    id: string;
    status?: string | null;
    'release-group'?: Pick<
      MbReleaseGroup,
      'id' | 'title' | 'primary-type' | 'secondary-types' | 'first-release-date'
    >;
  }>;
}

/**
 * The album a song is on: a studio album if it is on one, else a compilation, soundtrack or the
 * like (a live record or a single is never offered, an album is what gets added).
 */
function albumOf(recording: MbRecording) {
  const groups = (recording.releases ?? []).flatMap((release) =>
    release['release-group']?.id && release['release-group']['primary-type'] === 'Album'
      ? [{ group: release['release-group'], official: release.status === 'Official' }]
      : [],
  );
  const plain = groups.filter(({ group }) => (group['secondary-types'] ?? []).length === 0);
  const group = (plain.find((entry) => entry.official) ?? plain[0] ?? groups[0])?.group;
  return group ? { group, studio: plain.length > 0 } : undefined;
}

/**
 * Songs found by title, each offered as the album it is on: Rewatch holds a song with its album,
 * so "Karma Police" is added by adding "OK Computer".
 *
 * MusicBrainz has hundreds of recordings under a famous title (every live take is one) and no sign
 * of which is the famous one, so they are put in order here: songs of a studio album first, then
 * the ones on the most releases (the original is on far more records than a cover is). One song per
 * album, the best placed.
 */
export function normalizeMusicBrainzRecordings(
  recordings: MbRecording[],
  limit: number,
): ProviderHit[] {
  const ranked = recordings.flatMap((recording, order) => {
    const album = albumOf(recording);
    const title = shortText(recording.title);
    return album && title
      ? [{ recording, title, ...album, releases: recording.releases?.length ?? 0, order }]
      : [];
  });
  ranked.sort(
    (a, b) => Number(b.studio) - Number(a.studio) || b.releases - a.releases || a.order - b.order,
  );
  const seen = new Set<string>();
  const hits: ProviderHit[] = [];
  for (const { recording, title, group } of ranked) {
    if (hits.length >= limit) break;
    if (seen.has(group.id)) continue;
    seen.add(group.id);
    const names = (recording['artist-credit'] ?? []).map(
      (credit) => `${credit.name}${credit.joinphrase ?? ''}`,
    );
    hits.push({
      kind: 'album',
      externalId: group.id,
      title,
      year: parseDate(recording['first-release-date'] || group['first-release-date']).year,
      posterUrl: `https://coverartarchive.org/release-group/${group.id}/front-250`,
      byline: shortText(names.join('').trim(), 300),
      overview: shortText(`From the album “${group.title}”`, 200),
    });
  }
  return hits;
}

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class MusicBrainzProvider implements MediaProvider {
  readonly id = 'musicbrainz' as const;
  readonly kinds = ['album'] as const;

  /** `enrich` adds what MusicBrainz does not know (lyrics marking, store ids); it never fails an import. */
  constructor(
    private readonly http: ProviderHttpClient,
    private readonly enrich?: AlbumEnricher,
  ) {}

  async search(kind: ImportableKind, query: string, limit: number): Promise<ProviderHit[]> {
    if (kind !== 'album') {
      throw new ProviderError(this.id, 'unsupported', `cannot search for ${kind}`);
    }
    const words = luceneWords(query);
    if (!words) return [];
    const response = await this.http.getJson<{ 'release-groups'?: MbReleaseGroup[] }>(
      '/ws/2/release-group',
      {
        query: `(${words}) AND primarytype:album`,
        limit: String(Math.min(limit * 2, 25)),
        fmt: 'json',
      },
    );
    return normalizeMusicBrainzSearch(response['release-groups'] ?? [], limit);
  }

  async searchSongs(query: string, limit: number): Promise<ProviderHit[]> {
    const words = wordList(query);
    if (words.length === 0) return [];
    const response = await this.http.getJson<{ recordings?: MbRecording[] }>('/ws/2/recording', {
      query: songQuery(words),
      limit: '100',
      fmt: 'json',
    });
    return normalizeMusicBrainzRecordings(response.recordings ?? [], limit);
  }

  async searchArtists(query: string, limit: number): Promise<ProviderHit[]> {
    const words = wordList(query);
    if (words.length === 0) return [];
    const response = await this.http.getJson<{ 'release-groups'?: MbReleaseGroup[] }>(
      '/ws/2/release-group',
      { query: artistQuery(words), limit: '50', fmt: 'json' },
    );
    return normalizeMusicBrainzArtistAlbums(response['release-groups'] ?? [], limit);
  }

  async fetchMedia(kind: ImportableKind, externalId: string): Promise<NormalizedMedia> {
    if (kind !== 'album') throw new ProviderError(this.id, 'unsupported', `cannot import ${kind}`);
    if (!MBID.test(externalId)) {
      throw new ProviderError(this.id, 'not_found', `invalid release group id ${externalId}`);
    }
    const group = await this.http.getJson<MbReleaseGroup>(`/ws/2/release-group/${externalId}`, {
      inc: 'artist-credits+releases+genres',
      fmt: 'json',
    });
    const releaseId = pickRelease(group);
    const release = releaseId
      ? await this.http.getJson<MbRelease>(`/ws/2/release/${releaseId}`, {
          inc: 'recordings+artist-credits+isrcs',
          fmt: 'json',
        })
      : null;
    const album = normalizeMusicBrainz(group, release);
    return this.enrich ? this.enrich(album) : album;
  }
}
