import type { FavouriteCategory, ImagePurpose } from '@rewatch/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { profileFavourites, uploads, userProfiles, type UserProfileRow } from '../../db/schema';

export type ProfileFields = Partial<
  Pick<UserProfileRow, 'displayName' | 'bio' | 'pronouns' | 'location' | 'websiteUrl' | 'socials'>
>;

const IMAGE_COLUMN = { avatar: 'avatarKey', banner: 'bannerKey' } as const;

export const profilesRepository = {
  async find(db: DbExecutor, userId: string): Promise<UserProfileRow | undefined> {
    const [row] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId));
    return row;
  },

  async upsert(db: DbExecutor, userId: string, fields: ProfileFields): Promise<void> {
    if (Object.keys(fields).length === 0) return;
    await db
      .insert(userProfiles)
      .values({ userId, ...fields })
      .onConflictDoUpdate({ target: userProfiles.userId, set: fields });
  },

  /** Sets the image key and returns the previous one (row-locked against concurrent uploads). */
  async swapImage(
    db: DbExecutor,
    userId: string,
    purpose: ImagePurpose,
    key: string | null,
  ): Promise<string | null> {
    const column = IMAGE_COLUMN[purpose];
    await db.insert(userProfiles).values({ userId }).onConflictDoNothing();
    const [current] = await db
      .select({ key: userProfiles[column] })
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId))
      .for('update');
    await db
      .update(userProfiles)
      .set({ [column]: key })
      .where(eq(userProfiles.userId, userId));
    return current?.key ?? null;
  },

  async insertUpload(
    db: DbExecutor,
    values: {
      ownerId: string;
      purpose: ImagePurpose;
      storageKey: string;
      contentType: string;
      bytes: number;
      width: number;
      height: number;
    },
  ): Promise<void> {
    await db.insert(uploads).values(values);
  },

  async deleteUpload(db: DbExecutor, storageKey: string): Promise<void> {
    await db.delete(uploads).where(eq(uploads.storageKey, storageKey));
  },

  async uploadKeysOf(db: DbExecutor, ownerIds: string[]): Promise<string[]> {
    if (ownerIds.length === 0) return [];
    const rows = await db
      .select({ key: uploads.storageKey })
      .from(uploads)
      .where(inArray(uploads.ownerId, ownerIds));
    return rows.map((row) => row.key);
  },

  async isKnownUpload(db: DbExecutor, storageKey: string): Promise<boolean> {
    const rows = await db
      .select({ key: uploads.storageKey })
      .from(uploads)
      .where(eq(uploads.storageKey, storageKey));
    return rows.length > 0;
  },

  async favourites(
    db: DbExecutor,
    userId: string,
  ): Promise<
    Array<{
      category: FavouriteCategory;
      position: number;
      mediaId: string | null;
      personId: string | null;
    }>
  > {
    return db
      .select({
        category: profileFavourites.category,
        position: profileFavourites.position,
        mediaId: profileFavourites.mediaId,
        personId: profileFavourites.personId,
      })
      .from(profileFavourites)
      .where(eq(profileFavourites.userId, userId))
      .orderBy(profileFavourites.category, profileFavourites.position);
  },

  async replaceFavourites(
    db: DbExecutor,
    userId: string,
    category: FavouriteCategory,
    items: Array<{ mediaId: string } | { personId: string }>,
  ): Promise<void> {
    await db
      .delete(profileFavourites)
      .where(and(eq(profileFavourites.userId, userId), eq(profileFavourites.category, category)));
    if (items.length === 0) return;
    await db.insert(profileFavourites).values(
      items.map((item, index) => ({
        userId,
        category,
        position: index + 1,
        mediaId: 'mediaId' in item ? item.mediaId : null,
        personId: 'personId' in item ? item.personId : null,
      })),
    );
  },

  /** The shelves of (person, category) pairs, each in order. */
  async shelves(
    db: DbExecutor,
    pairs: Array<{ userId: string; category: FavouriteCategory }>,
  ): Promise<
    Array<{
      userId: string;
      category: FavouriteCategory;
      position: number;
      mediaId: string | null;
      personId: string | null;
    }>
  > {
    if (pairs.length === 0) return [];
    const result = await db.execute<{
      user_id: string;
      category: FavouriteCategory;
      position: number;
      media_id: string | null;
      person_id: string | null;
    }>(sql`
      SELECT f.user_id, f.category, f.position, f.media_id, f.person_id
      FROM unnest(${sql.param(pairs.map((p) => p.userId))}::uuid[],
                  ${sql.param(pairs.map((p) => p.category))}::text[]) AS p(user_id, category)
      JOIN profile_favourites f ON f.user_id = p.user_id AND f.category = p.category
      ORDER BY f.user_id, f.category, f.position
    `);
    return result.rows.map((row) => ({
      userId: row.user_id,
      category: row.category,
      position: row.position,
      mediaId: row.media_id,
      personId: row.person_id,
    }));
  },

  /** Serialises favourites edits per user and category. */
  async lockFavourites(db: DbExecutor, userId: string, category: FavouriteCategory): Promise<void> {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`favourites:${userId}:${category}`}, 0))`,
    );
  },
};
