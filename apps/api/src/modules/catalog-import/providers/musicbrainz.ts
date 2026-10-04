import type { ImportableKind } from '@rewatch/contracts';
import { mapMusicBrainzGenres, unique } from '../genre-map';
import type { ProviderHttpClient } from '../http';
import { countryCodes, parseDate, positiveInt, shortText } from '../normalize';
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
  const albumCredits = normalizeArtistCredits(group['artist-credit']);
  const albumType = group['primary-type'] ?? null;
  const formats = [albumType, ...(group['secondary-types'] ?? [])]
    .map((type) => (type ? FORMATS[type] : undefined))
    .filter((slug): slug is string => !!slug);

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
      durationMs: positiveInt(track.length ?? track.recording?.length),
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
    posterUrl: `https://coverartarchive.org/release-group/${group.id}/front-500`,
    attributes: albumType ? { albumType } : {},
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

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class MusicBrainzProvider implements MediaProvider {
  readonly id = 'musicbrainz' as const;
  readonly kinds = ['album'] as const;

  constructor(private readonly http: ProviderHttpClient) {}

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
          inc: 'recordings+artist-credits',
          fmt: 'json',
        })
      : null;
    return normalizeMusicBrainz(group, release);
  }
}
