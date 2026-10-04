import { sql, type SQL } from 'drizzle-orm';
import { notBlockedWith, visibleUser, VISIBLE_USER } from './repository';

/**
 * Row-level counterpart of the visibility resolver (`visibility.ts`), for
 * queries that list content from many authors at once (reviews, comments, lists,
 * and later the feed): the same rules, evaluated by the database per row.
 *
 *  - the author is a user others can see, and no block exists either way;
 *  - the author's profile setting (capped at "followers" for a private account)
 *    lets the viewer in; sections add their own setting on top.
 *
 * The query must alias `users` as `u` and `LEFT JOIN user_settings s ON s.user_id = u.id`
 * (`SETTINGS_JOIN`); a user without a settings row has the defaults (public). A
 * query that checks a second user (the target of a follow) names that user's
 * aliases with `Aliases`. `visibility.test.ts` pins this against the TypeScript policy.
 */
export const SETTINGS_JOIN = sql`LEFT JOIN user_settings s ON s.user_id = u.id`;

/** The aliases of a users table and its `user_settings` join in the query. */
export interface Aliases {
  user: string;
  settings: string;
}

const DEFAULT_ALIASES: Aliases = { user: 'u', settings: 's' };

export type ContentSection = 'diary' | 'ratings' | 'activity' | 'favourites';

const SECTION_COLUMN: Record<'profile' | ContentSection, string> = {
  profile: 'profile_visibility',
  diary: 'diary_visibility',
  ratings: 'ratings_visibility',
  activity: 'activity_visibility',
  favourites: 'favourites_visibility',
};

/** The setting's value as it applies: a private account's "public" is "followers". */
function effective(column: SQL, as: Aliases): SQL {
  const approval = sql.raw(`${as.settings}.require_follow_approval`);
  return sql`(CASE WHEN COALESCE(${approval}, false)
                    AND COALESCE(${column}, 'public') = 'public'
               THEN 'followers' ELSE COALESCE(${column}, 'public') END)`;
}

/** May `viewerId` (or an anonymous viewer) see what this setting guards on the author? */
function allows(viewerId: string | null, section: 'profile' | ContentSection, as: Aliases): SQL {
  const value = effective(sql.raw(`${as.settings}.${SECTION_COLUMN[section]}`), as);
  if (!viewerId) return sql`(${value} = 'public')`;
  const author = sql.raw(`${as.user}.id`);
  return sql`(${author} = ${viewerId}::uuid OR ${value} = 'public' OR (${value} = 'followers' AND EXISTS (
    SELECT 1 FROM follows f
    WHERE f.follower_id = ${viewerId}::uuid AND f.followee_id = ${author} AND f.status = 'accepted')))`;
}

/** The author exists for the viewer: visible account, not blocked either way, profile open to them. */
export function profileVisibleTo(viewerId: string | null, as: Aliases = DEFAULT_ALIASES): SQL {
  const visible = as === DEFAULT_ALIASES ? VISIBLE_USER : visibleUser(as.user);
  return sql`(${visible} AND ${notBlockedWith(viewerId, as.user)} AND ${allows(viewerId, 'profile', as)})`;
}

/** As `profileVisibleTo`, and the author's setting for this section lets the viewer in too. */
export function sectionVisibleTo(
  viewerId: string | null,
  section: ContentSection,
  as: Aliases = DEFAULT_ALIASES,
): SQL {
  return sql`(${profileVisibleTo(viewerId, as)} AND ${allows(viewerId, section, as)})`;
}

/** Only the section's own setting, for a query that has already checked the profile. */
export function sectionAllows(
  viewerId: string | null,
  section: ContentSection,
  as: Aliases = DEFAULT_ALIASES,
): SQL {
  return allows(viewerId, section, as);
}

/**
 * May the viewer open list `l` (owned by the author `u`)? Moderation shows it,
 * and then it is the owner's own, or the owner exists for the viewer (visible
 * account, no block either way) and its visibility lets them in: `public` as
 * far as the owner's profile does (ADR-031), `unlisted` for anyone with the
 * link, `private` for nobody else.
 */
export function listVisibleTo(viewerId: string | null): SQL {
  const own = viewerId ? sql`l.owner_id = ${viewerId}::uuid` : sql`FALSE`;
  return sql`(l.moderation_state = 'visible' AND (
    ${own}
    OR (l.visibility = 'public' AND ${profileVisibleTo(viewerId)})
    OR (l.visibility = 'unlisted' AND ${VISIBLE_USER} AND ${notBlockedWith(viewerId)})))`;
}

/**
 * As `listVisibleTo`, and the owner can always open their own list, whatever
 * moderation says: they get it with a notice. Only for reads that serve the
 * owner themselves (their list's page, their own lists); never for liking,
 * saving, commenting, the feed or notifications, which stay on `listVisibleTo`.
 */
export function listReadableBy(viewerId: string | null): SQL {
  return viewerId
    ? sql`(l.owner_id = ${viewerId}::uuid OR ${listVisibleTo(viewerId)})`
    : listVisibleTo(viewerId);
}
