import type { CreditRole, ImportableKind, MediaStatus, RelationType } from '@rewatch/contracts';
import { mapAniListGenres, unique } from '../genre-map';
import type { ProviderHttpClient } from '../http';
import {
  countryCodes,
  datePartsToString,
  parseDate,
  plainText,
  positiveInt,
  shortText,
} from '../normalize';
import {
  ProviderError,
  type MediaProvider,
  type NormalizedCredit,
  type NormalizedMedia,
  type NormalizedRelation,
  type ProviderHit,
  type StreamingLink,
} from '../types';

/** The language an anime is made in, by the country AniList says it comes from. */
const ANIME_LANGUAGE: Record<string, string> = { JP: 'ja', CN: 'zh', TW: 'zh', KR: 'ko' };

type DateParts = { year?: number | null; month?: number | null; day?: number | null } | null;

export interface AniListMedia {
  id: number;
  idMal?: number | null;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  duration?: number | null;
  startDate?: DateParts;
  endDate?: DateParts;
  title: { romaji?: string | null; english?: string | null; native?: string | null };
  description?: string | null;
  genres?: string[];
  isAdult?: boolean;
  countryOfOrigin?: string | null;
  coverImage?: { extraLarge?: string | null; large?: string | null } | null;
  bannerImage?: string | null;
  studios?: { nodes?: Array<{ id: number; name: string }> } | null;
  staff?: {
    edges?: Array<{
      role: string;
      node: {
        id: number;
        name: { full?: string | null; native?: string | null };
        image?: { large?: string | null } | null;
      };
    }>;
  } | null;
  relations?: {
    edges?: Array<{ relationType: string; node: { id: number; type?: string | null } }>;
  } | null;
}

export const ANILIST_MEDIA_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id idMal format status episodes duration
    startDate { year month day } endDate { year month day }
    title { romaji english native }
    description(asHtml: false)
    genres isAdult countryOfOrigin
    coverImage { extraLarge large } bannerImage
    studios(isMain: true) { nodes { id name } }
    staff(perPage: 25, sort: RELEVANCE) { edges { role node { id name { full native } image { large } } } }
    relations { edges { relationType node { id type } } }
  }
}`;

export const ANILIST_LINKS_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    externalLinks { site url type isDisabled icon }
  }
}`;

interface AniListLink {
  site?: string | null;
  url?: string | null;
  type?: string | null;
  isDisabled?: boolean | null;
  icon?: string | null;
}

/** The streaming sites among an anime's links (the others are its homepage, social accounts…). */
export function normalizeStreamingLinks(links: AniListLink[] | null | undefined): StreamingLink[] {
  const seen = new Set<string>();
  return (links ?? []).flatMap<StreamingLink>((link) => {
    const site = shortText(link.site, 100);
    const url = shortText(link.url, 500);
    if (link.type !== 'STREAMING' || link.isDisabled || !site || !url) return [];
    if (!/^https?:\/\//i.test(url) || seen.has(site)) return [];
    seen.add(site);
    return [{ site, url, icon: link.icon ?? null }];
  });
}

export const ANILIST_SEARCH_QUERY = `
query ($search: String, $perPage: Int) {
  Page(page: 1, perPage: $perPage) {
    media(search: $search, type: ANIME, isAdult: false, sort: SEARCH_MATCH) {
      id format startDate { year }
      title { romaji english native }
      description(asHtml: false)
      coverImage { large }
      studios(isMain: true) { nodes { name } }
    }
  }
}`;

interface AniListHit {
  id: number;
  format?: string | null;
  startDate?: { year?: number | null } | null;
  title: { romaji?: string | null; english?: string | null; native?: string | null };
  description?: string | null;
  coverImage?: { large?: string | null } | null;
  studios?: { nodes?: Array<{ name: string }> } | null;
}

/** Films (format MOVIE) and series are different kinds here; the search follows the same split. */
export function normalizeAniListSearch(
  kind: ImportableKind,
  hits: AniListHit[],
  limit: number,
): ProviderHit[] {
  return hits
    .filter((hit) => (hit.format === 'MOVIE') === (kind === 'film'))
    .flatMap<ProviderHit>((hit) => {
      const title =
        shortText(hit.title.english) ?? shortText(hit.title.romaji) ?? shortText(hit.title.native);
      if (!title) return [];
      return [
        {
          kind,
          externalId: String(hit.id),
          title,
          year: positiveInt(hit.startDate?.year) ?? null,
          posterUrl: hit.coverImage?.large ?? null,
          byline: shortText(hit.studios?.nodes?.[0]?.name, 300),
          overview: plainText(hit.description, 200),
        },
      ];
    })
    .slice(0, limit);
}

const STATUS: Record<string, MediaStatus> = {
  FINISHED: 'ended',
  RELEASING: 'airing',
  NOT_YET_RELEASED: 'announced',
  CANCELLED: 'canceled',
  HIATUS: 'airing',
};

/** "Director", "Music (eps 1-12)", "Original Creator" → Rewatch role. */
function staffRole(role: string, isFilm: boolean): CreditRole | null {
  const base = role
    .replace(/\s*\(.*\)\s*$/, '')
    .trim()
    .toLowerCase();
  if (base === 'director') return 'director';
  if (base === 'music') return 'composer';
  if (base === 'original creator' || base === 'original story')
    return isFilm ? 'writer' : 'creator';
  if (base === 'series composition' || base === 'script' || base === 'screenplay') return 'writer';
  return null;
}

/**
 * AniList edges describe the *node*: an edge `PREQUEL` means the node is this
 * entry's prequel, i.e. this entry is a sequel of it.
 */
const RELATIONS: Record<string, RelationType> = {
  PREQUEL: 'sequel_of',
  SEQUEL: 'prequel_of',
  PARENT: 'spin_off_of',
  SPIN_OFF: 'related',
  SIDE_STORY: 'related',
  ALTERNATIVE: 'version_of',
};

export function normalizeAniList(media: AniListMedia): NormalizedMedia {
  const isFilm = media.format === 'MOVIE';
  const started = parseDate(datePartsToString(media.startDate));
  const ended = parseDate(datePartsToString(media.endDate));
  const title =
    shortText(media.title.english) ??
    shortText(media.title.romaji) ??
    shortText(media.title.native);
  if (!title)
    throw new ProviderError('anilist', 'invalid_response', `entry ${media.id} has no title`);
  const originalTitle = shortText(media.title.native) ?? shortText(media.title.romaji);

  const credits: NormalizedCredit[] = [];
  const positions = new Map<CreditRole, number>();
  for (const edge of media.staff?.edges ?? []) {
    const role = staffRole(edge.role, isFilm);
    const name = shortText(edge.node.name.full, 300);
    if (!role || !name) continue;
    const position = positions.get(role) ?? 0;
    positions.set(role, position + 1);
    credits.push({
      role,
      position,
      person: {
        kind: 'person',
        name,
        sortName: null,
        imageUrl: edge.node.image?.large ?? null,
        externalIds: [{ namespace: 'anilist:staff', id: String(edge.node.id) }],
      },
    });
  }
  (media.studios?.nodes ?? []).forEach((studio, index) => {
    credits.push({
      role: 'studio',
      position: index,
      person: {
        kind: 'group',
        name: studio.name,
        externalIds: [{ namespace: 'anilist:studio', id: String(studio.id) }],
      },
    });
  });

  const relations: NormalizedRelation[] = (media.relations?.edges ?? []).flatMap((edge) => {
    const type = RELATIONS[edge.relationType];
    return type && edge.node.type === 'ANIME'
      ? [{ type, target: { namespace: 'anilist', id: String(edge.node.id) } }]
      : [];
  });

  const episodeCount = positiveInt(media.episodes);
  const minutes = positiveInt(media.duration);
  // AniList knows how many episodes a season has, not their titles: episodes are
  // created numbered and enriched when another provider supplies them.
  const children: NormalizedMedia[] =
    isFilm || !episodeCount
      ? []
      : [
          {
            kind: 'season',
            externalIds: [{ namespace: 'anilist:season', id: String(media.id) }],
            position: 1,
            title: 'Season 1',
            placeholderTitle: true,
            releaseDate: started.date,
            releaseYear: started.year,
            genres: [],
            credits: [],
            relations: [],
            children: Array.from({ length: Math.min(episodeCount, 2000) }, (_, index) => ({
              kind: 'episode' as const,
              externalIds: [{ namespace: 'anilist:episode', id: `${media.id}-${index + 1}` }],
              position: index + 1,
              title: `Episode ${index + 1}`,
              placeholderTitle: true,
              runtimeMinutes: minutes,
              genres: [],
              credits: [],
              relations: [],
              children: [],
            })),
          },
        ];

  return {
    kind: isFilm ? 'film' : 'series',
    externalIds: [
      { namespace: 'anilist', id: String(media.id) },
      ...(media.idMal ? [{ namespace: 'mal', id: String(media.idMal) }] : []),
    ],
    title,
    originalTitle: originalTitle && originalTitle !== title ? originalTitle : null,
    overview: plainText(media.description),
    releaseDate: started.date,
    releaseYear: started.year,
    endDate: isFilm ? null : ended.date,
    runtimeMinutes: minutes,
    status: media.status ? (STATUS[media.status] ?? null) : null,
    originalLanguage: ANIME_LANGUAGE[media.countryOfOrigin ?? ''] ?? null,
    countries: countryCodes([media.countryOfOrigin]),
    posterUrl: media.coverImage?.extraLarge ?? media.coverImage?.large ?? null,
    backdropUrl: media.bannerImage ?? null,
    isAdult: media.isAdult === true,
    genres: unique(['anime', 'animation', ...mapAniListGenres(media.genres ?? [])]),
    credits,
    children,
    relations,
  };
}

export class AniListProvider implements MediaProvider {
  readonly id = 'anilist' as const;
  readonly kinds = ['film', 'series'] as const;

  constructor(private readonly http: ProviderHttpClient) {}

  async search(kind: ImportableKind, query: string, limit: number): Promise<ProviderHit[]> {
    if (kind !== 'film' && kind !== 'series') {
      throw new ProviderError(this.id, 'unsupported', `cannot search for ${kind}`);
    }
    const response = await this.http.postJson<{
      data?: { Page?: { media?: AniListHit[] | null } | null };
    }>('/', {
      query: ANILIST_SEARCH_QUERY,
      // Films and series share one list, so ask for more than is wanted before splitting them.
      variables: { search: query, perPage: Math.min(limit * 2, 25) },
    });
    return normalizeAniListSearch(kind, response.data?.Page?.media ?? [], limit);
  }

  async fetchStreamingLinks(_kind: ImportableKind, externalId: string): Promise<StreamingLink[]> {
    if (!/^\d+$/.test(externalId)) {
      throw new ProviderError(this.id, 'not_found', `invalid AniList id ${externalId}`);
    }
    const response = await this.http.postJson<{
      data?: { Media?: { externalLinks?: AniListLink[] | null } | null };
    }>('/', { query: ANILIST_LINKS_QUERY, variables: { id: Number(externalId) } });
    return normalizeStreamingLinks(response.data?.Media?.externalLinks);
  }

  async fetchMedia(kind: ImportableKind, externalId: string): Promise<NormalizedMedia> {
    if (!/^\d+$/.test(externalId)) {
      throw new ProviderError(this.id, 'not_found', `invalid AniList id ${externalId}`);
    }
    const response = await this.http.postJson<{
      data?: { Media?: AniListMedia | null };
      errors?: Array<{ status?: number; message?: string }>;
    }>('/', { query: ANILIST_MEDIA_QUERY, variables: { id: Number(externalId) } });
    const media = response.data?.Media;
    if (!media) {
      const notFound = response.errors?.some((error) => error.status === 404);
      throw new ProviderError(
        this.id,
        notFound ? 'not_found' : 'invalid_response',
        `anime ${externalId}`,
      );
    }
    const normalized = normalizeAniList(media);
    if (normalized.kind !== kind) {
      throw new ProviderError(
        this.id,
        'unsupported',
        `anime ${externalId} is a ${normalized.kind}, not a ${kind}`,
      );
    }
    return normalized;
  }
}
