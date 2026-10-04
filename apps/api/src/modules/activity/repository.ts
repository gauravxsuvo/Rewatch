import {
  ACTIVITY_WINDOW_HOURS,
  type ActivityVerb,
  type FavouriteCategory,
  type MediaKind,
} from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import {
  profileVisibleTo,
  sectionAllows,
  sectionVisibleTo,
  SETTINGS_JOIN,
  type Aliases,
} from '../social/visibility-sql';

/** An activity as a viewer sees it: with its actor and what the viewer may know of them. */
export type ActivityRow = {
  id: string;
  actor_id: string;
  verb: ActivityVerb;
  entity_id: string;
  media_id: string | null;
  scope: FavouriteCategory | null;
  like_count: number;
  liked_by_me: boolean;
  /** The viewer may see the actor's ratings (a log's rating and like are shown only then). */
  ratings_visible: boolean;
  /** UTC ISO 8601, microsecond precision. */
  created_at: string;
  bumped_at: string;
  username: string;
  display_name: string | null;
  avatar_key: string | null;
};

export type ActivityCursor = { at: string; id: string };

/** Where a page of activity comes from. */
export type ActivityScope =
  /** People the viewer follows (accepted), minus the ones they muted. */
  | { feedOf: string }
  /** One person's own activity. */
  | { user: string }
  /** A single activity, if the viewer may see it. */
  | { activity: string };

const ISO = (column: SQL) =>
  sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const WINDOW_SECONDS = ACTIVITY_WINDOW_HOURS * 3600;

/** The target of a follow, as the viewer sees users. */
const TARGET: Aliases = { user: 't', settings: 'ts' };

/** Works the viewer can see: not merged away, not adult-flagged. */
const SHOWN_MEDIA = (alias: string) =>
  sql`${sql.raw(alias)}.merged_into_id IS NULL AND NOT ${sql.raw(alias)}.is_adult`;

/**
 * Does the activity `a`'s subject still exist, and may the viewer see it? The
 * actor's own activity setting and profile are checked separately (the actor is
 * `u`/`s`); this is what each verb adds: the diary / ratings / favourites
 * setting, the review being live, the list being public, the follow being
 * accepted and its target being someone the viewer can see.
 */
function subjectVisibleTo(viewerId: string | null): SQL {
  const listIsPublic = sql`EXISTS (
    SELECT 1 FROM lists l
    WHERE l.id = a.entity_id AND l.visibility = 'public' AND l.moderation_state = 'visible')`;
  return sql`(CASE a.verb
    WHEN 'logged' THEN ${sectionAllows(viewerId, 'diary')}
      AND EXISTS (SELECT 1 FROM diary_entries d WHERE d.id = a.entity_id)
    WHEN 'rated' THEN ${sectionAllows(viewerId, 'ratings')}
      AND EXISTS (SELECT 1 FROM user_media um
                  WHERE um.user_id = a.actor_id AND um.media_id = a.entity_id AND um.rating IS NOT NULL)
    WHEN 'reviewed' THEN EXISTS (
      SELECT 1 FROM reviews r
      WHERE r.id = a.entity_id AND r.deleted_at IS NULL AND r.moderation_state = 'visible')
    WHEN 'created_list' THEN ${listIsPublic}
    WHEN 'added_to_list' THEN ${listIsPublic}
      AND EXISTS (
        SELECT 1 FROM list_items i
        WHERE i.list_id = a.entity_id AND i.added_by = a.actor_id
          AND i.created_at BETWEEN a.created_at AND a.bumped_at
          AND (i.person_id IS NOT NULL OR EXISTS (
            SELECT 1 FROM media im WHERE im.id = i.media_id AND ${SHOWN_MEDIA('im')})))
    WHEN 'favourited' THEN ${sectionAllows(viewerId, 'favourites')}
      AND EXISTS (SELECT 1 FROM profile_favourites f WHERE f.user_id = a.actor_id AND f.category = a.scope)
    WHEN 'followed' THEN EXISTS (
        SELECT 1 FROM follows fo
        WHERE fo.follower_id = a.actor_id AND fo.followee_id = a.entity_id AND fo.status = 'accepted')
      AND EXISTS (
        SELECT 1 FROM users t LEFT JOIN user_settings ts ON ts.user_id = t.id
        WHERE t.id = a.entity_id AND ${profileVisibleTo(viewerId, TARGET)})
    ELSE FALSE END)`;
}

/** The actors a page draws from, as `u` (users) and `s` (their settings). */
function actorsOf(scope: ActivityScope): SQL {
  if ('feedOf' in scope) {
    return sql`follows f
      JOIN users u ON u.id = f.followee_id
      ${SETTINGS_JOIN}`;
  }
  return sql`users u ${SETTINGS_JOIN}`;
}

function scopeFilter(scope: ActivityScope): SQL {
  if ('feedOf' in scope) {
    return sql`f.follower_id = ${scope.feedOf} AND f.status = 'accepted'
      AND NOT EXISTS (SELECT 1 FROM mutes mu WHERE mu.muter_id = ${scope.feedOf} AND mu.muted_id = u.id)`;
  }
  if ('user' in scope) return sql`u.id = ${scope.user}`;
  return sql`u.id = (SELECT actor_id FROM activities WHERE id = ${scope.activity})`;
}

export const activityRepository = {
  // ── Writes: called inside the transaction of the change they report ─────────

  /**
   * Records an event. `bump` says what a repeat does: nothing (the event is
   * the same one), or move the activity to now (the subject changed again).
   */
  async record(
    db: DbExecutor,
    event: {
      actorId: string;
      verb: ActivityVerb;
      entityId: string;
      mediaId?: string | null;
      scope?: FavouriteCategory;
      /** The event's identity; the same key folds into one activity. */
      key: SQL | string;
      bump?: boolean;
    },
  ): Promise<void> {
    await db.execute(sql`
      INSERT INTO activities (actor_id, verb, entity_id, media_id, scope, dedupe_key)
      VALUES (${event.actorId}, ${event.verb}, ${event.entityId}, ${event.mediaId ?? null},
              ${event.scope ?? null}, ${event.key})
      ON CONFLICT (dedupe_key) DO ${
        event.bump
          ? sql`UPDATE SET bumped_at = greatest(activities.bumped_at, now()),
                             created_at = least(activities.created_at, now())`
          : sql`NOTHING`
      }
    `);
  },

  logged: (db: DbExecutor, actorId: string, entryId: string, mediaId: string) =>
    activityRepository.record(db, {
      actorId,
      verb: 'logged',
      entityId: entryId,
      mediaId,
      key: `logged:${entryId}`,
    }),

  unlogged: (db: DbExecutor, entryId: string) =>
    activityRepository.removeByKey(db, `logged:${entryId}`),

  /** A rating given or changed: one activity per person and work, moved up when it changes. */
  rated: (db: DbExecutor, actorId: string, mediaId: string) =>
    activityRepository.record(db, {
      actorId,
      verb: 'rated',
      entityId: mediaId,
      mediaId,
      key: `rated:${actorId}:${mediaId}`,
      bump: true,
    }),

  unrated: (db: DbExecutor, actorId: string, mediaId: string) =>
    activityRepository.removeByKey(db, `rated:${actorId}:${mediaId}`),

  reviewed: (db: DbExecutor, actorId: string, reviewId: string, mediaId: string) =>
    activityRepository.record(db, {
      actorId,
      verb: 'reviewed',
      entityId: reviewId,
      mediaId,
      key: `reviewed:${reviewId}`,
    }),

  unreviewed: (db: DbExecutor, reviewId: string) =>
    activityRepository.removeByKey(db, `reviewed:${reviewId}`),

  /** A list others can see: made public, or created that way. Once per list. */
  listCreated: (db: DbExecutor, actorId: string, listId: string) =>
    activityRepository.record(db, {
      actorId,
      verb: 'created_list',
      entityId: listId,
      key: `created_list:${listId}`,
    }),

  /**
   * An addition to a public list. Additions to one list by one person fold into
   * the activity of their `ACTIVITY_WINDOW_HOURS`-hour window (the caller holds
   * the list's lock, so the bucket is stable for the whole change).
   */
  listAddition: (db: DbExecutor, actorId: string, listId: string) =>
    activityRepository.record(db, {
      actorId,
      verb: 'added_to_list',
      entityId: listId,
      key: sql`${`added_to_list:${listId}:${actorId}:`}::text || (floor(extract(epoch FROM now()) / ${WINDOW_SECONDS})::bigint)::text`,
      bump: true,
    }),

  /** The shelf of one category changed (an item was added). */
  favourited: (db: DbExecutor, actorId: string, category: FavouriteCategory) =>
    activityRepository.record(db, {
      actorId,
      verb: 'favourited',
      entityId: actorId,
      scope: category,
      key: `favourited:${actorId}:${category}`,
      bump: true,
    }),

  unfavourited: (db: DbExecutor, actorId: string, category: FavouriteCategory) =>
    activityRepository.removeByKey(db, `favourited:${actorId}:${category}`),

  /** A follow that was accepted (it is shown once, and moves up if the follow is repeated). */
  followed: (db: DbExecutor, followerId: string, followeeId: string) =>
    activityRepository.record(db, {
      actorId: followerId,
      verb: 'followed',
      entityId: followeeId,
      key: `followed:${followerId}:${followeeId}`,
      bump: true,
    }),

  /** Follows accepted in one go (a private account opened up). */
  async followedMany(db: DbExecutor, followerIds: string[], followeeId: string): Promise<void> {
    if (followerIds.length === 0) return;
    await db.execute(sql`
      INSERT INTO activities (actor_id, verb, entity_id, dedupe_key)
      SELECT f, 'followed', ${followeeId}::uuid, 'followed:' || f::text || ':' || ${followeeId}::text
      FROM unnest(${sql.param(followerIds)}::uuid[]) AS f
      ON CONFLICT (dedupe_key) DO UPDATE
        SET bumped_at = greatest(activities.bumped_at, now()),
            created_at = least(activities.created_at, now())
    `);
  },

  unfollowed: (db: DbExecutor, followerId: string, followeeId: string) =>
    activityRepository.removeByKey(db, `followed:${followerId}:${followeeId}`),

  async removeByKey(db: DbExecutor, key: string): Promise<void> {
    await db.execute(sql`DELETE FROM activities WHERE dedupe_key = ${key}`);
  },

  /** Removes what was said about a subject that is gone (a list and all its additions). */
  async removeBySubject(db: DbExecutor, entityId: string): Promise<void> {
    await db.execute(sql`DELETE FROM activities WHERE entity_id = ${entityId}`);
  },

  // ── Reads ──────────────────────────────────────────────────────────────────

  /**
   * One page, newest first by `(bumped_at, id)`: the activities whose actor,
   * subject and work the viewer may see. For a feed each followed person is
   * probed through `activities_actor_idx` for at most `limit + 1` rows and the
   * results merged, so the work grows with the number of people followed, not
   * with how much anyone has done. The ordering names `NULLS LAST` because that
   * is how the index is declared.
   */
  async page(
    db: DbExecutor,
    params: {
      viewerId: string | null;
      scope: ActivityScope;
      verbs?: readonly ActivityVerb[];
      kind?: MediaKind;
      after: ActivityCursor | null;
      limit: number;
    },
  ): Promise<ActivityRow[]> {
    const { viewerId, scope, verbs, kind, after, limit } = params;
    // In a feed the probe names the follow row, not the user (the same id, by the join): tied to `f`, it
    // can only run for people the viewer follows. Tied to `u`, the planner is free to probe every visible
    // user first and filter to the followed ones afterwards, which it does on some statistics (3x the rows).
    const probe = sql`
      SELECT a.id, a.actor_id, a.verb, a.entity_id, a.media_id, a.scope, a.like_count,
             a.created_at, a.bumped_at
      FROM activities a
      WHERE a.actor_id = ${'feedOf' in scope ? sql`f.followee_id` : sql`u.id`}
        ${'activity' in scope ? sql`AND a.id = ${scope.activity}` : sql``}
        ${after ? sql`AND (a.bumped_at, a.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
        ${verbs ? sql`AND a.verb = ANY(${sql.param([...verbs])}::text[])` : sql``}
        AND ${subjectVisibleTo(viewerId)}
        AND ${
          kind
            ? sql`EXISTS (SELECT 1 FROM media m WHERE m.id = a.media_id AND m.kind = ${kind} AND ${SHOWN_MEDIA('m')})`
            : sql`(a.media_id IS NULL OR EXISTS (SELECT 1 FROM media m WHERE m.id = a.media_id AND ${SHOWN_MEDIA('m')}))`
        }
      ORDER BY a.bumped_at DESC NULLS LAST, a.id DESC NULLS LAST
      LIMIT ${limit + 1}`;
    const result = await db.execute<ActivityRow>(sql`
      SELECT act.id, act.actor_id, act.verb, act.entity_id, act.media_id, act.scope, act.like_count,
        ${
          viewerId
            ? sql`EXISTS (SELECT 1 FROM activity_likes al WHERE al.activity_id = act.id AND al.user_id = ${viewerId})`
            : sql`FALSE`
        } AS liked_by_me,
        ${sectionAllows(viewerId, 'ratings')} AS ratings_visible,
        ${ISO(sql`act.created_at`)} AS created_at, ${ISO(sql`act.bumped_at`)} AS bumped_at,
        u.username, p.display_name, p.avatar_key
      FROM ${actorsOf(scope)}
      CROSS JOIN LATERAL (${probe}) act
      LEFT JOIN user_profiles p ON p.user_id = u.id
      WHERE ${scopeFilter(scope)} AND ${sectionVisibleTo(viewerId, 'activity')}
      ORDER BY act.bumped_at DESC NULLS LAST, act.id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  // ── Likes ──────────────────────────────────────────────────────────────────

  async addLike(
    db: DbExecutor,
    activityId: string,
    userId: string,
  ): Promise<{ likeCount: number; added: boolean }> {
    const inserted = await db.execute(sql`
      INSERT INTO activity_likes (activity_id, user_id) VALUES (${activityId}, ${userId})
      ON CONFLICT DO NOTHING
    `);
    const added = (inserted.rowCount ?? 0) > 0;
    const result = await db.execute<{ like_count: number }>(sql`
      UPDATE activities SET like_count = greatest(like_count + ${added ? 1 : 0}, 0)
      WHERE id = ${activityId} RETURNING like_count
    `);
    return { likeCount: result.rows[0]!.like_count, added };
  },

  async removeLike(
    db: DbExecutor,
    activityId: string,
    userId: string,
  ): Promise<{ likeCount: number } | undefined> {
    const deleted = await db.execute(sql`
      DELETE FROM activity_likes WHERE activity_id = ${activityId} AND user_id = ${userId}
    `);
    const removed = (deleted.rowCount ?? 0) > 0;
    const result = await db.execute<{ like_count: number }>(sql`
      UPDATE activities SET like_count = greatest(like_count - ${removed ? 1 : 0}, 0)
      WHERE id = ${activityId} RETURNING like_count
    `);
    const row = result.rows[0];
    return row ? { likeCount: row.like_count } : undefined;
  },

  /** The activity and its actor, if it exists and the viewer may see it. */
  async visibleStub(
    db: DbExecutor,
    viewerId: string | null,
    id: string,
  ): Promise<{ id: string; actor_id: string } | undefined> {
    const [row] = await activityRepository.page(db, {
      viewerId,
      scope: { activity: id },
      after: null,
      limit: 1,
    });
    return row ? { id: row.id, actor_id: row.actor_id } : undefined;
  },

  // ── Maintenance ────────────────────────────────────────────────────────────

  /**
   * Nightly: removes activities whose subject no longer exists, and repairs like
   * counters. Reads hide such activities already; this keeps the table honest.
   * Returns how many rows were removed and how many counters repaired.
   */
  async reconcile(db: DbExecutor): Promise<{ removed: number; repaired: number }> {
    const gone = (verbs: string, exists: SQL) => sql`
      DELETE FROM activities a WHERE a.verb IN (${sql.raw(verbs)}) AND NOT EXISTS (${exists})`;
    const gone1 = await db.execute(
      gone(`'logged'`, sql`SELECT 1 FROM diary_entries d WHERE d.id = a.entity_id`),
    );
    const gone2 = await db.execute(
      gone(`'reviewed'`, sql`SELECT 1 FROM reviews r WHERE r.id = a.entity_id`),
    );
    const gone3 = await db.execute(
      gone(`'created_list', 'added_to_list'`, sql`SELECT 1 FROM lists l WHERE l.id = a.entity_id`),
    );
    const gone4 = await db.execute(
      gone(
        `'followed'`,
        sql`SELECT 1 FROM follows fo
            WHERE fo.follower_id = a.actor_id AND fo.followee_id = a.entity_id AND fo.status = 'accepted'`,
      ),
    );
    const gone5 = await db.execute(
      gone(
        `'favourited'`,
        sql`SELECT 1 FROM profile_favourites f WHERE f.user_id = a.actor_id AND f.category = a.scope`,
      ),
    );
    const gone6 = await db.execute(
      gone(
        `'rated'`,
        sql`SELECT 1 FROM user_media um
            WHERE um.user_id = a.actor_id AND um.media_id = a.entity_id AND um.rating IS NOT NULL`,
      ),
    );
    const removed = [gone1, gone2, gone3, gone4, gone5, gone6].reduce(
      (sum, result) => sum + (result.rowCount ?? 0),
      0,
    );
    const repaired = await db.execute(sql`
      UPDATE activities a SET like_count = coalesce(x.n, 0)
      FROM activities a2
      LEFT JOIN (SELECT activity_id, count(*)::int AS n FROM activity_likes GROUP BY activity_id) x
        ON x.activity_id = a2.id
      WHERE a.id = a2.id AND a.like_count <> coalesce(x.n, 0)
    `);
    return { removed, repaired: repaired.rowCount ?? 0 };
  },

  /**
   * Before accounts are erased: their likes leave other people's activities'
   * counters, and the follows of them that were announced go (their own
   * activities go with them).
   */
  async releaseUsers(db: DbExecutor, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    const ids = sql.param(userIds);
    await db.execute(sql`
      UPDATE activities a SET like_count = greatest(a.like_count - x.n, 0)
      FROM (SELECT activity_id, count(*)::int AS n FROM activity_likes
            WHERE user_id = ANY(${ids}::uuid[]) GROUP BY activity_id) x
      WHERE a.id = x.activity_id
    `);
    await db.execute(sql`
      DELETE FROM activities WHERE verb = 'followed' AND entity_id = ANY(${ids}::uuid[])
    `);
  },
};
