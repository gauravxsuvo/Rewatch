import type { ContentRating, CreditRole, ImportableKind, MediaStatus } from '@rewatch/contracts';
import { mapTmdbGenres, unique } from '../genre-map';
import type { ProviderHttpClient } from '../http';
import {
  contentRating,
  countryCodes,
  languageCode,
  parseDate,
  plainText,
  positiveInt,
  shortText,
} from '../normalize';
import {
  ProviderError,
  type ExternalRef,
  type MediaProvider,
  type NormalizedCredit,
  type NormalizedMedia,
  type NormalizedPerson,
  type ProviderHit,
  type WatchProvider,
  type WatchProviders,
} from '../types';

// ── Response shapes (only the fields Rewatch reads) ─────────────────────────────

interface TmdbGenre {
  id: number;
  name: string;
}
interface TmdbCast {
  id: number;
  name: string;
  character?: string | null;
  order?: number;
  profile_path?: string | null;
}
interface TmdbCrew {
  id: number;
  name: string;
  job: string;
  profile_path?: string | null;
}
interface TmdbCredits {
  cast?: TmdbCast[];
  crew?: TmdbCrew[];
}

export interface TmdbMovie {
  id: number;
  title: string;
  original_title?: string;
  overview?: string | null;
  tagline?: string | null;
  release_date?: string | null;
  runtime?: number | null;
  status?: string;
  original_language?: string;
  production_countries?: Array<{ iso_3166_1: string }>;
  origin_country?: string[];
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: TmdbGenre[];
  adult?: boolean;
  imdb_id?: string | null;
  credits?: TmdbCredits;
  external_ids?: { imdb_id?: string | null };
  /** Per country, each release with its certification (`type` 3 is the theatrical release). */
  release_dates?: {
    results?: Array<{
      iso_3166_1: string;
      release_dates?: Array<{ certification?: string | null; type?: number }>;
    }>;
  };
}

export interface TmdbSeries {
  id: number;
  name: string;
  original_name?: string;
  overview?: string | null;
  tagline?: string | null;
  first_air_date?: string | null;
  last_air_date?: string | null;
  status?: string;
  type?: string;
  original_language?: string;
  origin_country?: string[];
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: TmdbGenre[];
  adult?: boolean;
  episode_run_time?: number[];
  networks?: Array<{ name: string }>;
  created_by?: Array<{ id: number; name: string; profile_path?: string | null }>;
  seasons?: Array<{ season_number: number }>;
  credits?: TmdbCredits;
  external_ids?: { imdb_id?: string | null };
  /** Per country, the certification of the series. */
  content_ratings?: { results?: Array<{ iso_3166_1: string; rating?: string | null }> };
}

export interface TmdbSeason {
  id: number;
  name?: string;
  overview?: string | null;
  air_date?: string | null;
  poster_path?: string | null;
  season_number: number;
  episodes?: Array<{
    id: number;
    episode_number: number;
    name?: string;
    overview?: string | null;
    air_date?: string | null;
    runtime?: number | null;
    still_path?: string | null;
  }>;
}

// ── Normalisation ────────────────────────────────────────────────────────────

const IMAGE_BASE = 'https://image.tmdb.org/t/p';
const MAX_CAST = 20;
const MAX_SEASONS = 60;

const CREW_ROLES: Record<string, CreditRole> = {
  Director: 'director',
  Screenplay: 'writer',
  Writer: 'writer',
  Story: 'writer',
  'Original Music Composer': 'composer',
  Producer: 'producer',
  'Director of Photography': 'cinematographer',
  Editor: 'editor',
};

const STATUS: Record<string, MediaStatus> = {
  Rumored: 'announced',
  Planned: 'announced',
  'In Production': 'announced',
  'Post Production': 'announced',
  Pilot: 'announced',
  Released: 'released',
  'Returning Series': 'airing',
  Ended: 'ended',
  Canceled: 'canceled',
  Cancelled: 'canceled',
};

const image = (path: string | null | undefined, size: string) =>
  path ? `${IMAGE_BASE}/${size}${path}` : null;

function person(id: number, name: string, profilePath?: string | null): NormalizedPerson {
  return {
    kind: 'person',
    name,
    imageUrl: image(profilePath, 'w185'),
    externalIds: [{ namespace: 'tmdb:person', id: String(id) }],
  };
}

function normalizeCredits(credits: TmdbCredits | undefined): NormalizedCredit[] {
  const cast = (credits?.cast ?? [])
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .slice(0, MAX_CAST)
    .map<NormalizedCredit>((member, index) => ({
      person: person(member.id, member.name, member.profile_path),
      role: 'cast',
      characterName: shortText(member.character, 300),
      position: index,
    }));
  const positions = new Map<CreditRole, number>();
  const crew = (credits?.crew ?? []).flatMap<NormalizedCredit>((member) => {
    const role = CREW_ROLES[member.job];
    if (!role) return [];
    const position = positions.get(role) ?? 0;
    positions.set(role, position + 1);
    return [{ person: person(member.id, member.name, member.profile_path), role, position }];
  });
  return [...cast, ...crew];
}

/** TMDB has no anime flag: Japanese-language animation is treated as anime. */
function genresFor(genres: TmdbGenre[] | undefined, language: string | null): string[] {
  const slugs = mapTmdbGenres((genres ?? []).map((genre) => genre.name));
  if (slugs.includes('animation') && language === 'ja') slugs.push('anime');
  return unique(slugs);
}

/** The country whose certifications the catalog keeps. */
const CERTIFICATION_COUNTRY = 'US';

/** The certification of a film: the theatrical release's when it has one, else the first given. */
export function movieCertification(movie: TmdbMovie): ContentRating | null {
  const dates =
    movie.release_dates?.results?.find((entry) => entry.iso_3166_1 === CERTIFICATION_COUNTRY)
      ?.release_dates ?? [];
  const rated = dates.filter((date) => contentRating(date.certification) !== null);
  const chosen =
    rated.find((date) => date.type === 3) ?? rated.find((date) => date.type === 2) ?? rated[0];
  return contentRating(chosen?.certification);
}

/** The certification of a series. */
export function seriesCertification(series: TmdbSeries): ContentRating | null {
  const entry = series.content_ratings?.results?.find(
    (result) => result.iso_3166_1 === CERTIFICATION_COUNTRY,
  );
  return contentRating(entry?.rating);
}

function imdbRef(id: string | null | undefined): ExternalRef[] {
  return id && /^tt\d+$/.test(id) ? [{ namespace: 'imdb', id }] : [];
}

export function normalizeTmdbMovie(movie: TmdbMovie): NormalizedMedia {
  const released = parseDate(movie.release_date);
  const language = languageCode(movie.original_language);
  return {
    kind: 'film',
    externalIds: [
      { namespace: 'tmdb:movie', id: String(movie.id) },
      ...imdbRef(movie.external_ids?.imdb_id ?? movie.imdb_id),
    ],
    title: movie.title,
    originalTitle:
      movie.original_title && movie.original_title !== movie.title ? movie.original_title : null,
    overview: plainText(movie.overview),
    tagline: shortText(movie.tagline),
    releaseDate: released.date,
    releaseYear: released.year,
    runtimeMinutes: positiveInt(movie.runtime),
    status: movie.status ? (STATUS[movie.status] ?? null) : null,
    originalLanguage: language,
    countries: countryCodes([
      ...(movie.origin_country ?? []),
      ...(movie.production_countries ?? []).map((country) => country.iso_3166_1),
    ]),
    posterUrl: image(movie.poster_path, 'w500'),
    backdropUrl: image(movie.backdrop_path, 'w1280'),
    isAdult: movie.adult === true,
    contentRating: movieCertification(movie),
    genres: genresFor(movie.genres, language),
    credits: normalizeCredits(movie.credits),
    children: [],
    relations: [],
  };
}

export function normalizeTmdbSeason(season: TmdbSeason): NormalizedMedia {
  const aired = parseDate(season.air_date);
  return {
    kind: 'season',
    externalIds: [{ namespace: 'tmdb:season', id: String(season.id) }],
    position: season.season_number,
    title: shortText(season.name) ?? `Season ${season.season_number}`,
    overview: plainText(season.overview),
    releaseDate: aired.date,
    releaseYear: aired.year,
    posterUrl: image(season.poster_path, 'w500'),
    genres: [],
    credits: [],
    relations: [],
    children: (season.episodes ?? []).map<NormalizedMedia>((episode) => {
      const episodeAired = parseDate(episode.air_date);
      return {
        kind: 'episode',
        externalIds: [{ namespace: 'tmdb:episode', id: String(episode.id) }],
        position: episode.episode_number,
        title: shortText(episode.name) ?? `Episode ${episode.episode_number}`,
        overview: plainText(episode.overview),
        releaseDate: episodeAired.date,
        releaseYear: episodeAired.year,
        runtimeMinutes: positiveInt(episode.runtime),
        backdropUrl: image(episode.still_path, 'w780'),
        genres: [],
        credits: [],
        relations: [],
        children: [],
      };
    }),
  };
}

export function normalizeTmdbSeries(series: TmdbSeries, seasons: TmdbSeason[]): NormalizedMedia {
  const firstAired = parseDate(series.first_air_date);
  const language = languageCode(series.original_language);
  const genres = genresFor(series.genres, language);
  if (series.type === 'Miniseries') genres.push('miniseries');
  const creators = (series.created_by ?? []).map<NormalizedCredit>((creator, index) => ({
    person: person(creator.id, creator.name, creator.profile_path),
    role: 'creator',
    position: index,
  }));
  const network = series.networks?.[0]?.name;
  const runtime = series.episode_run_time?.find((minutes) => minutes > 0);
  return {
    kind: 'series',
    externalIds: [
      { namespace: 'tmdb:tv', id: String(series.id) },
      ...imdbRef(series.external_ids?.imdb_id),
    ],
    title: series.name,
    originalTitle:
      series.original_name && series.original_name !== series.name ? series.original_name : null,
    overview: plainText(series.overview),
    tagline: shortText(series.tagline),
    releaseDate: firstAired.date,
    releaseYear: firstAired.year,
    endDate:
      series.status === 'Ended' || series.status === 'Canceled'
        ? parseDate(series.last_air_date).date
        : null,
    runtimeMinutes: positiveInt(runtime),
    status: series.status ? (STATUS[series.status] ?? null) : null,
    originalLanguage: language,
    countries: countryCodes(series.origin_country ?? []),
    posterUrl: image(series.poster_path, 'w500'),
    backdropUrl: image(series.backdrop_path, 'w1280'),
    attributes: network ? { network } : {},
    isAdult: series.adult === true,
    contentRating: seriesCertification(series),
    genres: unique(genres),
    credits: [...creators, ...normalizeCredits(series.credits)],
    children: seasons
      .slice()
      .sort((a, b) => a.season_number - b.season_number)
      .map(normalizeTmdbSeason),
    relations: [],
  };
}

interface TmdbSearchResponse {
  results?: Array<{
    id: number;
    title?: string;
    name?: string;
    release_date?: string | null;
    first_air_date?: string | null;
    poster_path?: string | null;
    overview?: string | null;
    adult?: boolean;
  }>;
}

export function normalizeTmdbSearch(
  kind: 'film' | 'series',
  response: TmdbSearchResponse,
  limit: number,
): ProviderHit[] {
  return (response.results ?? [])
    .filter((result) => !result.adult && Number.isInteger(result.id))
    .flatMap<ProviderHit>((result) => {
      const title = shortText(result.title ?? result.name);
      if (!title) return [];
      return [
        {
          kind,
          externalId: String(result.id),
          title,
          year: parseDate(result.release_date ?? result.first_air_date).year,
          posterUrl: image(result.poster_path, 'w185'),
          byline: null,
          overview: plainText(result.overview, 200),
        },
      ];
    })
    .slice(0, limit);
}

// ── Where to watch ───────────────────────────────────────────────────────────

interface TmdbWatchEntry {
  provider_id: number;
  provider_name: string;
  logo_path?: string | null;
  display_priority?: number;
}

interface TmdbWatchResponse {
  results?: Record<
    string,
    {
      link?: string;
      flatrate?: TmdbWatchEntry[];
      free?: TmdbWatchEntry[];
      ads?: TmdbWatchEntry[];
      rent?: TmdbWatchEntry[];
      buy?: TmdbWatchEntry[];
    }
  >;
}

/** The most services of one kind kept for a country: the long tail is not worth a row each. */
const MAX_PROVIDERS = 12;

function watchList(entries: TmdbWatchEntry[] | undefined): WatchProvider[] {
  const seen = new Set<number>();
  return (entries ?? [])
    .slice()
    .sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))
    .flatMap<WatchProvider>((entry) => {
      const name = shortText(entry.provider_name, 100);
      if (!name || !Number.isInteger(entry.provider_id) || seen.has(entry.provider_id)) return [];
      seen.add(entry.provider_id);
      return [{ id: String(entry.provider_id), name, logoPath: entry.logo_path ?? null }];
    })
    .slice(0, MAX_PROVIDERS);
}

/** TMDB's watch-provider answer in our shape: by country, the services that offer the title. */
export function normalizeWatchProviders(response: TmdbWatchResponse): WatchProviders {
  const result: WatchProviders = {};
  for (const [country, entry] of Object.entries(response.results ?? {})) {
    if (!/^[A-Z]{2}$/.test(country)) continue;
    const offers = {
      link: shortText(entry.link, 500),
      stream: watchList(entry.flatrate),
      // Free to watch, with ads or without, is one choice to a viewer.
      free: watchList([...(entry.free ?? []), ...(entry.ads ?? [])]),
      rent: watchList(entry.rent),
      buy: watchList(entry.buy),
    };
    if (offers.stream.length + offers.free.length + offers.rent.length + offers.buy.length === 0) {
      continue;
    }
    result[country] = offers;
  }
  return result;
}

// ── Provider ─────────────────────────────────────────────────────────────────

export class TmdbProvider implements MediaProvider {
  readonly id = 'tmdb' as const;
  readonly kinds = ['film', 'series'] as const;

  constructor(private readonly http: ProviderHttpClient) {}

  async search(
    kind: ImportableKind,
    query: string,
    limit: number,
    options: { year?: number } = {},
  ): Promise<ProviderHit[]> {
    if (kind !== 'film' && kind !== 'series') {
      throw new ProviderError(this.id, 'unsupported', `cannot search for ${kind}`);
    }
    const params: Record<string, string> = { query, include_adult: 'false', page: '1' };
    if (options.year !== undefined) {
      params[kind === 'film' ? 'year' : 'first_air_date_year'] = String(options.year);
    }
    const response = await this.http.getJson<TmdbSearchResponse>(
      kind === 'film' ? '/3/search/movie' : '/3/search/tv',
      params,
    );
    return normalizeTmdbSearch(kind, response, limit);
  }

  async fetchWatchProviders(kind: ImportableKind, externalId: string): Promise<WatchProviders> {
    if (!/^\d+$/.test(externalId) || (kind !== 'film' && kind !== 'series')) {
      throw new ProviderError(this.id, 'not_found', `no watch providers for ${kind} ${externalId}`);
    }
    const response = await this.http.getJson<TmdbWatchResponse>(
      `/3/${kind === 'film' ? 'movie' : 'tv'}/${externalId}/watch/providers`,
    );
    return normalizeWatchProviders(response);
  }

  async fetchMedia(kind: ImportableKind, externalId: string): Promise<NormalizedMedia> {
    if (!/^\d+$/.test(externalId)) {
      throw new ProviderError(this.id, 'not_found', `invalid TMDB id ${externalId}`);
    }
    if (kind === 'film') {
      return normalizeTmdbMovie(
        await this.http.getJson<TmdbMovie>(`/3/movie/${externalId}`, {
          append_to_response: 'credits,external_ids,release_dates',
        }),
      );
    }
    if (kind === 'series') {
      const series = await this.http.getJson<TmdbSeries>(`/3/tv/${externalId}`, {
        append_to_response: 'credits,external_ids,content_ratings',
      });
      const numbers = (series.seasons ?? [])
        .map((season) => season.season_number)
        .slice(0, MAX_SEASONS);
      const seasons: TmdbSeason[] = [];
      for (const number of numbers) {
        seasons.push(await this.http.getJson<TmdbSeason>(`/3/tv/${externalId}/season/${number}`));
      }
      return normalizeTmdbSeries(series, seasons);
    }
    throw new ProviderError(this.id, 'unsupported', `cannot import ${kind}`);
  }
}
