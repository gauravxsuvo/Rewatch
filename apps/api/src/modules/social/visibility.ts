import type { Visibility } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';

/**
 * The central visibility resolver. Every module that shows a user's content
 * (profile, favourites, and in later phases diary, ratings, lists, activity)
 * asks it what the viewer may see — never the client.
 */

/** The viewer's standing towards a content owner. */
export type Audience = 'self' | 'follower' | 'other' | 'anonymous';

export interface Access {
  audience: Audience;
  /** The owner blocked the viewer: the owner's content does not exist for them. */
  blockedByOwner: boolean;
  /** The viewer blocked the owner: the owner's content is hidden from them. */
  blockingOwner: boolean;
  following: 'none' | 'pending' | 'accepted';
  followedBy: boolean;
  muting: boolean;
}

/** Pure policy: may this audience see content with this visibility? */
export function canView(audience: Audience, visibility: Visibility): boolean {
  switch (visibility) {
    case 'public':
      return true;
    case 'followers':
      return audience === 'self' || audience === 'follower';
    case 'private':
      return audience === 'self';
  }
}

/**
 * The visibility that actually applies to a section: a private account (one
 * that approves followers) shows nothing to non-followers, so its "public"
 * sections are capped at "followers".
 */
export function effectiveVisibility(visibility: Visibility, privateAccount: boolean): Visibility {
  return privateAccount && visibility === 'public' ? 'followers' : visibility;
}

/** Resolves the relationship between a viewer (or nobody) and an owner in one query. */
export async function resolveAccess(
  db: DbExecutor,
  viewerId: string | null,
  ownerId: string,
): Promise<Access> {
  const none: Access = {
    audience: 'anonymous',
    blockedByOwner: false,
    blockingOwner: false,
    following: 'none',
    followedBy: false,
    muting: false,
  };
  if (!viewerId) return none;
  if (viewerId === ownerId) return { ...none, audience: 'self' };

  const result = await db.execute<{
    following: 'accepted' | 'pending' | null;
    followed_by: boolean;
    blocking: boolean;
    blocked_by: boolean;
    muting: boolean;
  }>(sql`
    SELECT
      (SELECT status FROM follows WHERE follower_id = ${viewerId} AND followee_id = ${ownerId}) AS following,
      EXISTS (SELECT 1 FROM follows WHERE follower_id = ${ownerId} AND followee_id = ${viewerId} AND status = 'accepted') AS followed_by,
      EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ${viewerId} AND blocked_id = ${ownerId}) AS blocking,
      EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ${ownerId} AND blocked_id = ${viewerId}) AS blocked_by,
      EXISTS (SELECT 1 FROM mutes WHERE muter_id = ${viewerId} AND muted_id = ${ownerId}) AS muting
  `);
  const row = result.rows[0]!;
  return {
    audience: row.following === 'accepted' ? 'follower' : 'other',
    blockedByOwner: row.blocked_by,
    blockingOwner: row.blocking,
    following: row.following ?? 'none',
    followedBy: row.followed_by,
    muting: row.muting,
  };
}
