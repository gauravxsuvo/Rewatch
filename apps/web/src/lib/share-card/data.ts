import 'server-only';
import type { Favourites, Profile, Stats } from '@rewatch/contracts';
import { apiPublic, apiServer } from '@/lib/api/server';
import {
  cardIdentity,
  hoursOf,
  initialsOf,
  pickShelf,
  type Shelf,
  type ShelfItem,
} from '@/lib/share';
import { fetchArtwork, fetchUpload, SHAPES } from './images';
import { optional, printedLink } from './read';

export interface CardData {
  name: string;
  username: string;
  showHandle: boolean;
  initials: string;
  /** The profile picture as a data address, or null when there is none to show. */
  avatar: string | null;
  stats: { titles: string; hours: string; rewatches: string } | null;
  shelf: (Omit<Shelf, 'items'> & { items: Array<ShelfItem & { image: string | null }> }) | null;
  /** "rewatch.cc/@maya", printed on the card. */
  link: string;
}

/** What a profile shows: the profile, its numbers and its favourites. */
export interface ProfileFacts {
  profile: Profile;
  stats: Stats | null;
  favourites: Favourites | null;
}

/**
 * Reads a profile and what the reader may see of it. With `asVisitor` nothing of the reader is
 * sent, so the result is what everyone is shown (for previews other sites fetch). Null when there
 * is no such person.
 */
export async function readProfile(
  username: string,
  asVisitor: boolean,
): Promise<ProfileFacts | null> {
  const read = asVisitor ? apiPublic : apiServer;
  const profile = await optional(
    read<Profile>(`/users/${encodeURIComponent(username.toLowerCase())}`),
  );
  if (!profile) return null;
  const [stats, favourites] = await Promise.all([
    profile.access.diary ? optional(read<Stats>(`/users/${profile.username}/stats`)) : null,
    profile.access.favourites
      ? optional(read<Favourites>(`/users/${profile.username}/favourites`))
      : null,
  ]);
  return { profile, stats, favourites };
}

/**
 * Everything the 9:16 share card prints, limited to what the person asking may already see on
 * the profile: stats follow the diary setting and favourites follow theirs, exactly as the API
 * decides. Null when there is no such person.
 */
export async function loadCardData(username: string): Promise<CardData | null> {
  const facts = await readProfile(username, false);
  if (!facts) return null;
  const { profile, stats, favourites } = facts;

  const shelf = pickShelf(favourites);
  const [avatar, ...covers] = await Promise.all([
    fetchUpload(profile.avatarUrl, SHAPES.avatar),
    ...(shelf?.items ?? []).map((item) =>
      fetchArtwork(item.imageUrl, shelf!.square ? SHAPES.square : SHAPES.poster),
    ),
  ]);

  const { name, showHandle } = cardIdentity(profile.displayName, profile.username);
  const overview = stats?.overview;
  return {
    name,
    username: profile.username,
    showHandle,
    initials: initialsOf(name),
    avatar,
    stats:
      overview && overview.works + overview.episodes + overview.tracks > 0
        ? {
            titles: overview.works.toLocaleString('en'),
            hours: hoursOf(overview.minutes),
            rewatches: overview.rewatches.toLocaleString('en'),
          }
        : null,
    shelf: shelf
      ? {
          ...shelf,
          items: shelf.items.map((item, index) => ({ ...item, image: covers[index] ?? null })),
        }
      : null,
    link: printedLink(`/@${profile.username}`),
  };
}
