import {
  FAVOURITE_CATEGORIES,
  SocialErrorCode,
  toSocialLinks,
  type FavouriteCategory,
  type FavouriteItem,
  type Favourites,
  type ImagePurpose,
  type Profile,
  type SocialPlatform,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { AppError, notFound } from '../../lib/errors';
import { processImage } from '../../lib/images';
import { fileUrl, newStorageKey, STORAGE_KEY_PATTERN, type ObjectStorage } from '../../lib/storage';
import { activityRepository } from '../activity/repository';
import type { Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import type { PeopleService } from '../people/service';
import type { SocialService } from '../social/service';
import { profilesRepository as repo, type ProfileFields } from './repository';

/** A profile edit as it arrives: the places come as a list, and are stored as a map. */
type ProfileUpdate = Omit<ProfileFields, 'socials'> & {
  socials?: Array<{ platform: SocialPlatform; value: string }>;
};

const IMAGE_FOLDER: Record<ImagePurpose, string> = { avatar: 'avatars', banner: 'banners' };

/** Which works may be pinned in each category. */
const CATEGORY_RULES: Record<
  Exclude<FavouriteCategory, 'artist'>,
  (work: { kind: string; formats: string[] }) => boolean
> = {
  film: (work) => work.kind === 'film',
  series: (work) => work.kind === 'series',
  anime: (work) =>
    (work.kind === 'film' || work.kind === 'series') && work.formats.includes('anime'),
  album: (work) => work.kind === 'album',
  track: (work) => work.kind === 'track',
};

const invalidFavourite = (index: number, message: string) =>
  new AppError(400, SocialErrorCode.InvalidFavourite, message, {
    fields: [{ path: `body.items.${index}`, message }],
  });

export interface ProfilesServiceDeps {
  db: Database;
  storage: ObjectStorage;
  social: SocialService;
  media: MediaService;
  people: PeopleService;
}

export function createProfilesService({ db, storage, social, media, people }: ProfilesServiceDeps) {
  async function owner(username: string) {
    const user = await social.findUser(username);
    if (!user) throw notFound('No such user');
    return user;
  }

  async function favouritesOf(userId: string): Promise<Favourites> {
    const rows = await repo.favourites(db, userId);
    const mediaIds = rows.flatMap((row) => (row.mediaId ? [row.mediaId] : []));
    const personIds = rows.flatMap((row) => (row.personId ? [row.personId] : []));
    const [mediaSummaries, personSummaries] = await Promise.all([
      media.summariesByIds(mediaIds),
      people.summariesByIds(personIds),
    ]);
    const mediaById = new Map(mediaSummaries.map((item) => [item.id, item]));
    return {
      categories: FAVOURITE_CATEGORIES.map((category) => ({
        category,
        items: rows
          .filter((row) => row.category === category)
          .flatMap((row) => {
            const item = {
              position: row.position,
              media: row.mediaId ? (mediaById.get(row.mediaId) ?? null) : null,
              person: row.personId ? (personSummaries.get(row.personId) ?? null) : null,
            };
            // A work that became hidden (merged, adult) drops out silently.
            return item.media || item.person ? [item] : [];
          }),
      })),
    };
  }

  /** The profile as this viewer may see it; 404 if it does not exist for them. */
  async function getProfile(viewer: Viewer | null, username: string): Promise<Profile> {
    const user = await owner(username);
    const view = await social.profileAccess(viewer?.userId ?? null, user.id);
    if (!view) throw notFound('No such user');
    const [profile, counts] = await Promise.all([repo.find(db, user.id), social.counts(user.id)]);
    const details = view.details;
    return {
      id: user.id,
      username: user.username,
      displayName: profile?.displayName ?? null,
      avatarUrl: fileUrl(profile?.avatarKey),
      bannerUrl: details ? fileUrl(profile?.bannerKey) : null,
      bio: details ? (profile?.bio ?? null) : null,
      pronouns: details ? (profile?.pronouns ?? null) : null,
      location: details ? (profile?.location ?? null) : null,
      websiteUrl: details ? (profile?.websiteUrl ?? null) : null,
      socials: details ? toSocialLinks(profile?.socials ?? {}) : [],
      joinedAt: new Date(user.created_at).toISOString(),
      isPrivate: view.settings.requireFollowApproval,
      counts,
      relationship: viewer ? social.relationship(view.access) : null,
      access: {
        details,
        favourites: view.favourites,
        connections: view.connections,
        diary: view.diary,
        ratings: view.ratings,
        backlog: view.backlog,
        activity: view.activity,
      },
    };
  }

  return {
    getProfile,

    async updateProfile(viewer: Viewer, update: ProfileUpdate): Promise<Profile> {
      const { socials, ...fields } = update;
      await repo.upsert(db, viewer.userId, {
        ...fields,
        // The whole set is replaced: a place that is left out is removed.
        ...(socials
          ? { socials: Object.fromEntries(socials.map((s) => [s.platform, s.value])) }
          : {}),
      });
      return getProfile(viewer, viewer.username);
    },

    /** Display name and avatar for the signed-in account (`/me`). */
    async identity(
      userId: string,
    ): Promise<{ displayName: string | null; avatarUrl: string | null }> {
      const profile = await repo.find(db, userId);
      return { displayName: profile?.displayName ?? null, avatarUrl: fileUrl(profile?.avatarKey) };
    },

    async getFavourites(viewer: Viewer | null, username: string): Promise<Favourites> {
      const user = await owner(username);
      const view = await social.profileAccess(viewer?.userId ?? null, user.id);
      if (!view?.favourites) throw notFound('No such user');
      return favouritesOf(user.id);
    },

    /** Shelves for (person, category) pairs, keyed `userId:category` (hidden works drop out). */
    async shelves(
      pairs: Array<{ userId: string; category: FavouriteCategory }>,
    ): Promise<Map<string, FavouriteItem[]>> {
      const rows = await repo.shelves(db, pairs);
      const [works, persons] = await Promise.all([
        media.summariesByIds(rows.flatMap((row) => (row.mediaId ? [row.mediaId] : []))),
        people.summariesByIds(rows.flatMap((row) => (row.personId ? [row.personId] : []))),
      ]);
      const mediaById = new Map(works.map((item) => [item.id, item]));
      const shelves = new Map<string, FavouriteItem[]>();
      for (const row of rows) {
        const item = {
          position: row.position,
          media: row.mediaId ? (mediaById.get(row.mediaId) ?? null) : null,
          person: row.personId ? (persons.get(row.personId) ?? null) : null,
        };
        if (!item.media && !item.person) continue;
        const key = `${row.userId}:${row.category}`;
        shelves.set(key, [...(shelves.get(key) ?? []), item]);
      }
      return shelves;
    },

    /** Replaces the ordered favourites of one category (at most five). */
    async setFavourites(
      viewer: Viewer,
      category: FavouriteCategory,
      items: Array<{ mediaId: string } | { personId: string }>,
    ): Promise<Favourites> {
      const seen = new Set<string>();
      items.forEach((item, index) => {
        const id = 'mediaId' in item ? item.mediaId : item.personId;
        if (seen.has(id)) throw invalidFavourite(index, 'Already in this category');
        seen.add(id);
        if ((category === 'artist') !== 'personId' in item) {
          throw invalidFavourite(
            index,
            category === 'artist' ? 'Pick an artist' : 'Pick a work, not a person',
          );
        }
      });

      if (category === 'artist') {
        const found = await people.summariesByIds(
          items.map((item) => (item as { personId: string }).personId),
        );
        items.forEach((item, index) => {
          if (!found.has((item as { personId: string }).personId)) {
            throw invalidFavourite(index, 'No such artist');
          }
        });
      } else {
        const rule = CATEGORY_RULES[category];
        const works = await media.classify(
          items.map((item) => (item as { mediaId: string }).mediaId),
        );
        items.forEach((item, index) => {
          const work = works.get((item as { mediaId: string }).mediaId);
          if (!work) throw invalidFavourite(index, 'No such work');
          if (!rule(work))
            throw invalidFavourite(
              index,
              `That is not a ${category === 'anime' ? 'anime' : category}`,
            );
        });
      }

      await db.transaction(async (tx) => {
        await repo.lockFavourites(tx, viewer.userId, category);
        const had = new Set(
          (await repo.favourites(tx, viewer.userId))
            .filter((row) => row.category === category)
            .map((row) => row.mediaId ?? row.personId),
        );
        await repo.replaceFavourites(tx, viewer.userId, category, items);
        if (items.length === 0) {
          await activityRepository.unfavourited(tx, viewer.userId, category);
        } else if (
          items.some((item) => !had.has('mediaId' in item ? item.mediaId : item.personId))
        ) {
          // Something new went on the shelf (reordering or removing alone is not news).
          await activityRepository.favourited(tx, viewer.userId, category);
        }
      });
      return favouritesOf(viewer.userId);
    },

    /**
     * Validates, re-encodes and stores a new avatar/banner, then swaps it in.
     * The previous file is deleted only after the swap commits; a failed swap
     * removes the new file.
     */
    async setImage(viewer: Viewer, purpose: ImagePurpose, body: Buffer): Promise<{ url: string }> {
      const image = await processImage(body, purpose);
      const key = newStorageKey(IMAGE_FOLDER[purpose]);
      await storage.put(key, image.body, image.contentType);
      let previous: string | null;
      try {
        previous = await db.transaction(async (tx) => {
          await repo.insertUpload(tx, {
            ownerId: viewer.userId,
            purpose,
            storageKey: key,
            contentType: image.contentType,
            bytes: image.body.length,
            width: image.width,
            height: image.height,
          });
          const old = await repo.swapImage(tx, viewer.userId, purpose, key);
          if (old) await repo.deleteUpload(tx, old);
          return old;
        });
      } catch (error) {
        await storage.delete(key).catch(() => {});
        throw error;
      }
      if (previous) await storage.delete(previous).catch(() => {});
      return { url: fileUrl(key)! };
    },

    async removeImage(viewer: Viewer, purpose: ImagePurpose): Promise<void> {
      const previous = await db.transaction(async (tx) => {
        const old = await repo.swapImage(tx, viewer.userId, purpose, null);
        if (old) await repo.deleteUpload(tx, old);
        return old;
      });
      if (previous) await storage.delete(previous).catch(() => {});
    },

    /**
     * Moderation: clears the free text of a profile and removes both images.
     * Runs in the caller's transaction (which holds the account's row); the
     * caller deletes the returned files once it commits. `before` is what was
     * cleared, for the record.
     */
    async scrub(
      tx: DbExecutor,
      userId: string,
    ): Promise<{ before: Record<string, string | null>; files: string[] }> {
      const current = await repo.find(tx, userId);
      const before = {
        displayName: current?.displayName ?? null,
        bio: current?.bio ?? null,
        pronouns: current?.pronouns ?? null,
        location: current?.location ?? null,
        websiteUrl: current?.websiteUrl ?? null,
        socials: Object.keys(current?.socials ?? {}).join(', ') || null,
      };
      await repo.upsert(tx, userId, {
        displayName: null,
        bio: null,
        pronouns: null,
        location: null,
        websiteUrl: null,
        socials: {},
      });
      const files: string[] = [];
      for (const purpose of ['avatar', 'banner'] as const) {
        const old = await repo.swapImage(tx, userId, purpose, null);
        if (old) {
          await repo.deleteUpload(tx, old);
          files.push(old);
        }
      }
      return { before, files };
    },

    /** A stored upload's bytes; only keys the server issued and still tracks are served. */
    async readFile(key: string): Promise<Buffer | null> {
      if (!STORAGE_KEY_PATTERN.test(key) || !(await repo.isKnownUpload(db, key))) return null;
      return storage.get(key);
    },

    /** Storage keys owned by these users (for erasure with the account). */
    uploadKeysOf: (userIds: string[]) => repo.uploadKeysOf(db, userIds),
    deleteFiles: async (keys: string[]) => {
      for (const key of keys) await storage.delete(key).catch(() => {});
    },
  };
}

export type ProfilesService = ReturnType<typeof createProfilesService>;
