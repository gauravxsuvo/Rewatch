import {
  ACTIVITY_TYPES,
  MEDIA_KINDS,
  type Activity,
  type ActivityItem,
  type ActivityType,
  type FavouriteCategory,
  type MediaKind,
} from '@rewatch/contracts';

export const TYPE_LABEL: Record<ActivityType, string> = {
  logs: 'Logs',
  ratings: 'Ratings',
  reviews: 'Reviews',
  lists: 'Lists',
  favourites: 'Favourites',
  follows: 'Follows',
};

export const KIND_FILTER_LABEL: Record<MediaKind, string> = {
  film: 'Films',
  series: 'Series',
  season: 'Seasons',
  episode: 'Episodes',
  album: 'Albums',
  track: 'Tracks',
};

/** What the page is narrowed to (both optional: everything). */
export interface ActivityFilters {
  type?: ActivityType;
  kind?: MediaKind;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The filters in a page's search params; anything that is not a known type or kind is ignored. */
export function parseFilters(
  query: Record<string, string | string[] | undefined>,
): ActivityFilters {
  const type = ACTIVITY_TYPES.find((value) => value === first(query.type));
  const kind = MEDIA_KINDS.find((value) => value === first(query.kind));
  return { ...(type ? { type } : {}), ...(kind ? { kind } : {}) };
}

/** The query string of an activity request (no leading `?`). */
export function activityQuery(
  filters: ActivityFilters,
  options: { cursor?: string | null; limit?: number } = {},
): string {
  const query = new URLSearchParams();
  if (filters.type) query.set('type', filters.type);
  if (filters.kind) query.set('kind', filters.kind);
  query.set('limit', String(options.limit ?? 20));
  if (options.cursor) query.set('cursor', options.cursor);
  return query.toString();
}

const NOUN: Record<MediaKind, [string, string]> = {
  film: ['film', 'films'],
  series: ['series', 'series'],
  season: ['season', 'seasons'],
  episode: ['episode', 'episodes'],
  album: ['album', 'albums'],
  track: ['track', 'tracks'],
};

/** "watched" for things you watch, "listened to" for music. */
export const consumedVerb = (kind: MediaKind): string =>
  kind === 'album' || kind === 'track' ? 'listened to' : 'watched';

/** "albums" when every item shown is an album, "people" for people, otherwise "works". */
export function additionNoun(items: ActivityItem[], count: number): string {
  const kinds = new Set(items.map((item) => (item.media ? item.media.kind : 'person')));
  const [only] = kinds.size === 1 ? [...kinds] : [];
  if (only === 'person') return count === 1 ? 'person' : 'people';
  if (only) return NOUN[only as MediaKind][count === 1 ? 0 : 1];
  return count === 1 ? 'work' : 'works';
}

/** The shelf a favourites activity is about: "films", "artists" … */
export const FAVOURITE_NOUN: Record<FavouriteCategory, string> = {
  film: 'films',
  series: 'series',
  anime: 'anime',
  album: 'albums',
  track: 'tracks',
  artist: 'artists',
};

/** What a person did, to follow their name: "watched", "added 12 albums to", "followed". */
export function activityPhrase(activity: Activity): string {
  switch (activity.verb) {
    case 'logged':
      return consumedVerb(activity.entry.media.kind);
    case 'rated':
      return 'rated';
    case 'reviewed':
      return 'reviewed';
    case 'created_list':
      return 'created a list';
    case 'added_to_list':
      return `added ${activity.count.toLocaleString('en')} ${additionNoun(activity.items, activity.count)} to`;
    case 'favourited':
      return `updated their favourite ${FAVOURITE_NOUN[activity.category]}`;
    case 'followed':
      return 'followed';
  }
}

/**
 * What the heart on a card likes: reviews and lists have their own likes (the
 * ones shown on their pages); everything else is liked as an activity.
 */
export function likeTarget(activity: Activity): 'review' | 'list' | 'activity' {
  switch (activity.verb) {
    case 'reviewed':
      return 'review';
    case 'created_list':
    case 'added_to_list':
      return 'list';
    default:
      return 'activity';
  }
}
