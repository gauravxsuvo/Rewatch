import { z } from 'zod';
import { clearable, CONTROL, multiLine, singleLine } from './fields';
import { mediaSummarySchema, personSummarySchema } from './media';
import { pageSchema } from './pagination';
import { usernameSchema } from './auth';
import { socialLinkSchema, socialsInputSchema } from './socials';

// ── Enums & limits ───────────────────────────────────────────────────────────

/** Who may see a part of a profile. */
export const VISIBILITIES = ['public', 'followers', 'private'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const LIST_VISIBILITIES = ['public', 'unlisted', 'private'] as const;
export const SPOILER_PREFERENCES = ['never', 'progress', 'always'] as const;

export const FAVOURITE_CATEGORIES = [
  'film',
  'series',
  'anime',
  'album',
  'track',
  'artist',
] as const;
export type FavouriteCategory = (typeof FAVOURITE_CATEGORIES)[number];
export const FAVOURITES_PER_CATEGORY = 5;

export const IMAGE_PURPOSES = ['avatar', 'banner'] as const;
export type ImagePurpose = (typeof IMAGE_PURPOSES)[number];
/** Accepted upload types (sniffed from content, not trusted from the header). */
export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/**
 * The most an upload may weigh, by purpose. The web app crops a photo and shrinks the result to
 * fit before it sends it, so a large phone photo is fine to pick but never reaches the server.
 */
export const IMAGE_MAX_BYTES = {
  avatar: 1024 * 1024,
  banner: 2 * 1024 * 1024,
} as const satisfies Record<ImagePurpose, number>;

export const PROFILE_LIMITS = {
  displayName: 50,
  bio: 500,
  pronouns: 30,
  location: 60,
  websiteUrl: 200,
} as const;

export const SocialErrorCode = {
  CannotFollowSelf: 'cannot_follow_self',
  Blocked: 'blocked',
  InvalidFavourite: 'invalid_favourite',
  InvalidImage: 'invalid_image',
} as const;

// ── Field rules ──────────────────────────────────────────────────────────────

/** A web address; nothing (or `null`) clears it, and an address without `https://` gets it. */
const websiteUrl = clearable(
  z
    .string()
    .trim()
    .max(PROFILE_LIMITS.websiteUrl, `At most ${PROFILE_LIMITS.websiteUrl} characters`)
    .transform((value) =>
      value === '' ? null : /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`,
    )
    .refine(
      (value) =>
        value === null ||
        (z.url({ protocol: /^https?$/ }).safeParse(value).success && !CONTROL.test(value)),
      'Enter a web address (https://…)',
    ),
);

// ── Shapes ───────────────────────────────────────────────────────────────────

export const userSummarySchema = z.object({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string().nullable(),
  /** A path on the API origin (`/v1/files/…`) or the full address of the file on the CDN, or null. */
  avatarUrl: z.string().nullable(),
});

export const relationshipSchema = z.object({
  isSelf: z.boolean(),
  /** The viewer's follow of this user. */
  following: z.enum(['none', 'pending', 'accepted']),
  /** This user follows the viewer. */
  followedBy: z.boolean(),
  blocking: z.boolean(),
  muting: z.boolean(),
});

export const profileSchema = userSummarySchema.extend({
  bannerUrl: z.string().nullable(),
  bio: z.string().nullable(),
  pronouns: z.string().nullable(),
  location: z.string().nullable(),
  websiteUrl: z.string().nullable(),
  /** Where else to find them; empty when the viewer may not see the profile's details. */
  socials: z.array(socialLinkSchema),
  joinedAt: z.iso.datetime(),
  /** Follows need approval. */
  isPrivate: z.boolean(),
  counts: z.object({ followers: z.number().int(), following: z.number().int() }),
  /** Null for anonymous viewers. */
  relationship: relationshipSchema.nullable(),
  /** What this viewer may see; hidden fields above are null. */
  access: z.object({
    details: z.boolean(),
    favourites: z.boolean(),
    connections: z.boolean(),
    /** Phase 5 sections: may the viewer open this person's diary, ratings and backlog? */
    diary: z.boolean(),
    ratings: z.boolean(),
    backlog: z.boolean(),
    /** May the viewer open this person's activity page? */
    activity: z.boolean(),
  }),
});

export const favouriteItemSchema = z.object({
  position: z.number().int(),
  media: mediaSummarySchema.nullable(),
  person: personSummarySchema.nullable(),
});

export const favouritesSchema = z.object({
  categories: z.array(
    z.object({ category: z.enum(FAVOURITE_CATEGORIES), items: z.array(favouriteItemSchema) }),
  ),
});

export const settingsSchema = z.object({
  profileVisibility: z.enum(VISIBILITIES),
  favouritesVisibility: z.enum(VISIBILITIES),
  activityVisibility: z.enum(VISIBILITIES),
  diaryVisibility: z.enum(VISIBILITIES),
  ratingsVisibility: z.enum(VISIBILITIES),
  backlogVisibility: z.enum(VISIBILITIES),
  defaultListVisibility: z.enum(LIST_VISIBILITIES),
  requireFollowApproval: z.boolean(),
  showSpoilers: z.enum(SPOILER_PREFERENCES),
});

export const followResultSchema = z.object({ status: z.enum(['accepted', 'pending']) });

export const userPageSchema = pageSchema(userSummarySchema);

export const followRequestPageSchema = pageSchema(
  z.object({ user: userSummarySchema, requestedAt: z.iso.datetime() }),
);

export const imageUploadResponseSchema = z.object({ url: z.string() });

// ── Requests ─────────────────────────────────────────────────────────────────

export const usernameParamsSchema = z.object({ username: usernameSchema });
export const userIdParamsSchema = z.object({ userId: z.uuid() });
export const favouriteCategoryParamsSchema = z.object({ category: z.enum(FAVOURITE_CATEGORIES) });
export const imagePurposeParamsSchema = z.object({ purpose: z.enum(IMAGE_PURPOSES) });

/** Partial update; empty strings clear a field. */
export const profileUpdateBodySchema = z
  .object({
    displayName: singleLine(PROFILE_LIMITS.displayName),
    bio: multiLine(PROFILE_LIMITS.bio),
    pronouns: singleLine(PROFILE_LIMITS.pronouns),
    location: singleLine(PROFILE_LIMITS.location),
    websiteUrl,
    /** The whole set, replacing what is there: leave out a place to remove it. */
    socials: socialsInputSchema,
  })
  .partial();

export const settingsUpdateBodySchema = settingsSchema.partial();

export const favouritesUpdateBodySchema = z.object({
  items: z
    .array(
      z.union([
        z.object({ mediaId: z.uuid() }).strict(),
        z.object({ personId: z.uuid() }).strict(),
      ]),
    )
    .max(FAVOURITES_PER_CATEGORY, `At most ${FAVOURITES_PER_CATEGORY} favourites per category`),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type UserSummary = z.infer<typeof userSummarySchema>;
export type Relationship = z.infer<typeof relationshipSchema>;
export type Profile = z.infer<typeof profileSchema>;
export type Favourites = z.infer<typeof favouritesSchema>;
export type FavouriteItem = z.infer<typeof favouriteItemSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type FollowResult = z.infer<typeof followResultSchema>;
export type FollowRequestPage = z.infer<typeof followRequestPageSchema>;
export type ProfileUpdateBody = z.input<typeof profileUpdateBodySchema>;
