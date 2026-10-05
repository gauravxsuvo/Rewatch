import {
  FAVOURITE_CATEGORIES,
  FAVOURITES_PER_CATEGORY,
  IMAGE_PURPOSES,
  LIST_VISIBILITIES,
  PROFILE_LIMITS,
  SPOILER_PREFERENCES,
  VISIBILITIES,
  type FavouriteCategory,
  type ImagePurpose,
  type SocialPlatform,
  type Visibility,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { media, people } from './catalog';
import { oneOf, primaryId, timestamptz } from './columns';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/** Public identity beyond the username. A missing row means "all defaults". */
export const userProfiles = pgTable(
  'user_profiles',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text(),
    bio: text(),
    pronouns: text(),
    location: text(),
    websiteUrl: text(),
    /** Usernames by place (`{ "instagram": "maya" }`); links are built from them when read. */
    socials: jsonb().$type<Partial<Record<SocialPlatform, string>>>().notNull().default({}),
    /** Object-storage keys of the current images. */
    avatarKey: text(),
    bannerKey: text(),
    updatedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    // Searching members by display name (accents and case ignored, as for titles).
    index('user_profiles_display_name_prefix_idx').using(
      'btree',
      sql`immutable_unaccent(lower(${t.displayName})) text_pattern_ops`,
    ),
    index('user_profiles_display_name_trgm_idx').using(
      'gin',
      sql`immutable_unaccent(lower(${t.displayName})) gin_trgm_ops`,
    ),
    check(
      'user_profiles_display_name_check',
      sql`char_length(${t.displayName}) <= ${sql.raw(String(PROFILE_LIMITS.displayName))}`,
    ),
    check(
      'user_profiles_bio_check',
      sql`char_length(${t.bio}) <= ${sql.raw(String(PROFILE_LIMITS.bio))}`,
    ),
    check(
      'user_profiles_pronouns_check',
      sql`char_length(${t.pronouns}) <= ${sql.raw(String(PROFILE_LIMITS.pronouns))}`,
    ),
    check(
      'user_profiles_location_check',
      sql`char_length(${t.location}) <= ${sql.raw(String(PROFILE_LIMITS.location))}`,
    ),
    check('user_profiles_socials_check', sql`jsonb_typeof(${t.socials}) = 'object'`),
    check(
      'user_profiles_website_url_check',
      sql`char_length(${t.websiteUrl}) <= ${sql.raw(String(PROFILE_LIMITS.websiteUrl))} AND ${t.websiteUrl} ~ '^https?://'`,
    ),
  ],
);

/** Privacy and preferences. A missing row means "all defaults". */
export const userSettings = pgTable(
  'user_settings',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    profileVisibility: text().$type<Visibility>().notNull().default('public'),
    favouritesVisibility: text().$type<Visibility>().notNull().default('public'),
    activityVisibility: text().$type<Visibility>().notNull().default('public'),
    diaryVisibility: text().$type<Visibility>().notNull().default('public'),
    ratingsVisibility: text().$type<Visibility>().notNull().default('public'),
    backlogVisibility: text().$type<Visibility>().notNull().default('public'),
    defaultListVisibility: text()
      .$type<(typeof LIST_VISIBILITIES)[number]>()
      .notNull()
      .default('public'),
    requireFollowApproval: boolean().notNull().default(false),
    showSpoilers: text()
      .$type<(typeof SPOILER_PREFERENCES)[number]>()
      .notNull()
      .default('progress'),
    updatedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check('user_settings_profile_visibility_check', oneOf(t.profileVisibility, VISIBILITIES)),
    check('user_settings_favourites_visibility_check', oneOf(t.favouritesVisibility, VISIBILITIES)),
    check('user_settings_activity_visibility_check', oneOf(t.activityVisibility, VISIBILITIES)),
    check('user_settings_diary_visibility_check', oneOf(t.diaryVisibility, VISIBILITIES)),
    check('user_settings_ratings_visibility_check', oneOf(t.ratingsVisibility, VISIBILITIES)),
    check('user_settings_backlog_visibility_check', oneOf(t.backlogVisibility, VISIBILITIES)),
    check(
      'user_settings_default_list_visibility_check',
      oneOf(t.defaultListVisibility, LIST_VISIBILITIES),
    ),
    check('user_settings_show_spoilers_check', oneOf(t.showSpoilers, SPOILER_PREFERENCES)),
  ],
);

/** Pinned identity: up to five works (or artists) per category. Exclusive arc (ADR-017). */
export const profileFavourites = pgTable(
  'profile_favourites',
  {
    userId: userRef(),
    category: text().$type<FavouriteCategory>().notNull(),
    position: smallint().notNull(),
    mediaId: uuid().references(() => media.id, { onDelete: 'restrict' }),
    personId: uuid().references(() => people.id, { onDelete: 'restrict' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.category, t.position] }),
    uniqueIndex('profile_favourites_media_key')
      .on(t.userId, t.category, t.mediaId)
      .where(sql`${t.mediaId} IS NOT NULL`),
    uniqueIndex('profile_favourites_person_key')
      .on(t.userId, t.category, t.personId)
      .where(sql`${t.personId} IS NOT NULL`),
    index('profile_favourites_media_idx').on(t.mediaId),
    index('profile_favourites_person_idx').on(t.personId),
    check('profile_favourites_category_check', oneOf(t.category, FAVOURITE_CATEGORIES)),
    check(
      'profile_favourites_position_check',
      sql`${t.position} BETWEEN 1 AND ${sql.raw(String(FAVOURITES_PER_CATEGORY))}`,
    ),
    check('profile_favourites_arc_check', sql`num_nonnulls(${t.mediaId}, ${t.personId}) = 1`),
    check(
      'profile_favourites_artist_check',
      sql`(${t.category} = 'artist') = (${t.personId} IS NOT NULL)`,
    ),
  ],
);

export const follows = pgTable(
  'follows',
  {
    followerId: userRef(),
    followeeId: userRef(),
    /** `pending` until a private account approves the request. */
    status: text().$type<'accepted' | 'pending'>().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.followerId, t.followeeId] }),
    index('follows_followee_idx').on(t.followeeId, t.status, t.createdAt.desc()),
    index('follows_follower_idx').on(t.followerId, t.status, t.createdAt.desc()),
    check('follows_status_check', oneOf(t.status, ['accepted', 'pending'])),
    check('follows_self_check', sql`${t.followerId} <> ${t.followeeId}`),
  ],
);

export const blocks = pgTable(
  'blocks',
  {
    blockerId: userRef(),
    blockedId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    index('blocks_blocked_idx').on(t.blockedId, t.blockerId),
    check('blocks_self_check', sql`${t.blockerId} <> ${t.blockedId}`),
  ],
);

export const mutes = pgTable(
  'mutes',
  {
    muterId: userRef(),
    mutedId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.muterId, t.mutedId] }),
    index('mutes_muted_idx').on(t.mutedId, t.muterId),
    check('mutes_self_check', sql`${t.muterId} <> ${t.mutedId}`),
  ],
);

/**
 * Denormalised per-user counters, updated in the same transaction as the change.
 * The follower counters belong to the social module; the rest (Phase 12) to
 * `modules/statistics`: the person's current state, and `stats_checked_at`, the
 * marker that their rows in `user_feature_stats` / `user_period_stats` are a
 * complete baseline (NULL = rebuild them before trusting them).
 */
export const userStats = pgTable(
  'user_stats',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    followersCount: integer().notNull().default(0),
    followingCount: integer().notNull().default(0),
    /** Works liked (any kind). */
    likedCount: integer().notNull().default(0),
    /** Series being watched, on hold and dropped. */
    inProgressCount: integer().notNull().default(0),
    pausedCount: integer().notNull().default(0),
    droppedCount: integer().notNull().default(0),
    backlogCount: integer().notNull().default(0),
    statsCheckedAt: timestamptz(),
    /** When their statistics rows last changed: what the taste profile is refreshed from (Phase 13). */
    statsChangedAt: timestamptz(),
  },
  (t) => [
    index('user_stats_checked_idx').on(t.statsCheckedAt.asc().nullsFirst()),
    index('user_stats_changed_idx')
      .on(t.statsChangedAt)
      .where(sql`${t.statsChangedAt} IS NOT NULL`),
    check('user_stats_followers_check', sql`${t.followersCount} >= 0`),
    check('user_stats_following_check', sql`${t.followingCount} >= 0`),
    check(
      'user_stats_state_check',
      sql`${t.likedCount} >= 0 AND ${t.inProgressCount} >= 0 AND ${t.pausedCount} >= 0
        AND ${t.droppedCount} >= 0 AND ${t.backlogCount} >= 0`,
    ),
  ],
);

/** Every stored image (re-encoded), so files can be cleaned up with their owner. */
export const uploads = pgTable(
  'uploads',
  {
    id: primaryId(),
    ownerId: userRef(),
    purpose: text().$type<ImagePurpose>().notNull(),
    storageKey: text().notNull(),
    contentType: text().notNull(),
    bytes: integer().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uploads_storage_key_key').on(t.storageKey),
    index('uploads_owner_idx').on(t.ownerId),
    check('uploads_purpose_check', oneOf(t.purpose, IMAGE_PURPOSES)),
    check('uploads_storage_key_check', sql`${t.storageKey} ~ '^[a-z]+/[0-9a-f-]{36}\\.webp$'`),
  ],
);

export type UserProfileRow = typeof userProfiles.$inferSelect;
export type UserSettingsRow = typeof userSettings.$inferSelect;
