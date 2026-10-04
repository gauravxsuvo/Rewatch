import {
  NOTIFICATION_ACTOR_PREVIEW,
  type ActivityVerb,
  type NotificationEntityType,
  type NotificationType,
  type NotifiedAction,
  type ReportReason,
} from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { notBlockedWith, visibleUser } from '../social/repository';
import {
  listVisibleTo,
  profileVisibleTo,
  SETTINGS_JOIN,
  type Aliases,
} from '../social/visibility-sql';

/** A notification as its recipient reads it, before the subject is looked up. */
export type NotificationRow = {
  id: string;
  type: NotificationType;
  entity_type: NotificationEntityType;
  entity_id: string;
  actor_count: number;
  read: boolean;
  /** UTC ISO 8601, microsecond precision. */
  bumped_at: string;
  /** The latest people the recipient can see, newest first. */
  actor_ids: string[];
};

export type NotificationCursor = { at: string; id: string };

const ISO = (column: SQL) =>
  sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** What happened, and to whom. */
export interface NotifyEvent {
  type: NotificationType;
  /** Everyone who should hear of it; those who opted out, muted or blocked the actor, or are gone, are skipped. */
  recipientIds: string[];
  actorId: string;
  entity: { type: NotificationEntityType; id: string };
  /** Folds into the recipient's open (unread) notification with this key. */
  group?: string;
  /** One notification per recipient and key: repeating the event does nothing, or with `renew` shows it as new again. */
  dedupe?: string;
  renew?: boolean;
}

// ── Read-time visibility ─────────────────────────────────────────────────────
// What a notification points at must still exist and the recipient must still be
// allowed to open it; the people behind it must still exist for them (ADR-036).
// The fragments mirror the review / list / comment readers.

/** A review the viewer can open: live, shown, its work shown, its author open to them. */
function reviewOpenTo(viewerId: string, reviewId: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM reviews r
    JOIN users u ON u.id = r.user_id
    ${SETTINGS_JOIN}
    JOIN media m ON m.id = r.media_id AND m.merged_into_id IS NULL AND NOT m.is_adult
    WHERE r.id = ${reviewId} AND r.deleted_at IS NULL AND r.moderation_state = 'visible'
      AND ${profileVisibleTo(viewerId)})`;
}

function listOpenTo(viewerId: string, listId: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM lists l
    JOIN users u ON u.id = l.owner_id
    ${SETTINGS_JOIN}
    WHERE l.id = ${listId} AND ${listVisibleTo(viewerId)})`;
}

/** A discussion the viewer can open: live, shown, its work or person standing, its author open to them. */
function discussionOpenTo(viewerId: string, discussionId: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM discussions d
    JOIN users u ON u.id = d.author_id
    ${SETTINGS_JOIN}
    LEFT JOIN media m ON m.id = d.media_id
    LEFT JOIN people pe ON pe.id = d.person_id
    WHERE d.id = ${discussionId} AND d.deleted_at IS NULL AND d.moderation_state = 'visible'
      AND (d.person_id IS NULL OR pe.merged_into_id IS NULL)
      AND (d.media_id IS NULL OR (m.merged_into_id IS NULL AND NOT m.is_adult))
      AND ${profileVisibleTo(viewerId)})`;
}

const COMMENT_AUTHOR: Aliases = { user: 'cu', settings: 'cs' };

/** A comment the viewer can read: live, shown, its author and the review or list under it open to them. */
function commentOpenTo(viewerId: string, commentId: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM comments c
    JOIN users cu ON cu.id = c.author_id
    LEFT JOIN user_settings cs ON cs.user_id = cu.id
    WHERE c.id = ${commentId} AND c.deleted_at IS NULL AND c.moderation_state = 'visible'
      AND ${profileVisibleTo(viewerId, COMMENT_AUTHOR)}
      AND ((c.review_id IS NOT NULL AND ${reviewOpenTo(viewerId, sql`c.review_id`)})
        OR (c.list_id IS NOT NULL AND ${listOpenTo(viewerId, sql`c.list_id`)})
        OR (c.discussion_id IS NOT NULL AND ${discussionOpenTo(viewerId, sql`c.discussion_id`)})))`;
}

/** The notification `n`'s subject exists for the viewer. Only the branch of its type runs. */
function subjectOpenTo(viewerId: string): SQL {
  return sql`(CASE n.entity_type
    WHEN 'user' THEN TRUE
    WHEN 'moderation_action' THEN EXISTS (
      SELECT 1 FROM moderation_actions a WHERE a.id = n.entity_id AND a.target_user_id = ${viewerId}::uuid)
    WHEN 'review' THEN ${reviewOpenTo(viewerId, sql`n.entity_id`)}
    WHEN 'list' THEN ${listOpenTo(viewerId, sql`n.entity_id`)}
    WHEN 'comment' THEN ${commentOpenTo(viewerId, sql`n.entity_id`)}
    WHEN 'discussion' THEN ${discussionOpenTo(viewerId, sql`n.entity_id`)}
    WHEN 'activity' THEN EXISTS (SELECT 1 FROM activities a WHERE a.id = n.entity_id)
    ELSE FALSE END)`;
}

/** `au` is a person behind the notification: an account others can see, not blocked either way, not muted. */
function actorShownTo(viewerId: string): SQL {
  return sql`${visibleUser('au')} AND ${notBlockedWith(viewerId, 'au')}
    AND NOT EXISTS (SELECT 1 FROM mutes mu WHERE mu.muter_id = ${viewerId} AND mu.muted_id = au.id)`;
}

/** Joins in `act.ids`: the latest few people of `n` the viewer can see (empty: the notification is hidden). */
function latestActors(viewerId: string): SQL {
  return sql`CROSS JOIN LATERAL (
    SELECT coalesce(array_agg(x.actor_id ORDER BY x.created_at DESC, x.actor_id DESC), ARRAY[]::uuid[])::text[] AS ids
    FROM (
      SELECT na.actor_id, na.created_at
      FROM notification_actors na
      JOIN users au ON au.id = na.actor_id
      WHERE na.notification_id = n.id AND ${actorShownTo(viewerId)}
      ORDER BY na.created_at DESC, na.actor_id DESC
      LIMIT ${NOTIFICATION_ACTOR_PREVIEW}
    ) x
  ) act`;
}

// ── Subject lookups (for presenting) ─────────────────────────────────────────

export type ReviewRefRow = { id: string; user_id: string; media_id: string };
export type ListRefRow = { id: string; slug: string; title: string; owner_id: string };
export type CommentRefRow = {
  id: string;
  body: string;
  review_id: string | null;
  list_id: string | null;
  discussion_id: string | null;
  /** The comment hangs under a review or discussion that contains spoilers. */
  spoiler: boolean;
};
export type DiscussionRefRow = {
  id: string;
  title: string;
  author_id: string;
  media_id: string | null;
  person_id: string | null;
};
export type ActivityRefRow = { id: string; verb: ActivityVerb; media_id: string | null };
export type DecisionRefRow = {
  id: string;
  action: NotifiedAction;
  entity_type: 'review' | 'comment' | 'list' | 'discussion' | 'user';
  category: ReportReason | null;
  message: string | null;
  expires_at: string | null;
  subject: { label: string; path: string | null };
};

export const notificationRepository = {
  // ── Writes: called inside the transaction of the event they report ──────────

  /**
   * Tells people something happened. The recipient's preference, block and mute
   * settings are applied here, in the statement that creates the notification,
   * so nothing reaches someone who asked not to hear it, and nobody is told of
   * their own actions. Events that repeat fold into the open notification
   * (grouped) or are ignored (single).
   */
  async notify(db: DbExecutor, event: NotifyEvent): Promise<void> {
    if (event.recipientIds.length === 0) return;
    const actor = sql`${event.actorId}::uuid`;
    const conflict = event.group
      ? sql`ON CONFLICT (recipient_id, group_key) WHERE read_at IS NULL AND group_key IS NOT NULL
            DO UPDATE SET bumped_at = greatest(notifications.bumped_at, now())`
      : event.renew
        ? sql`ON CONFLICT (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL
              DO UPDATE SET bumped_at = greatest(notifications.bumped_at, now()), read_at = NULL`
        : sql`ON CONFLICT (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`;
    const upserted = await db.execute<{ id: string }>(sql`
      INSERT INTO notifications (recipient_id, type, entity_type, entity_id, group_key, dedupe_key)
      SELECT r.id, ${event.type}::text, ${event.entity.type}::text, ${event.entity.id}::uuid,
             ${event.group ?? null}::text, ${event.dedupe ?? null}::text
      FROM users r
      WHERE r.id = ANY(${sql.param(event.recipientIds)}::uuid[]) AND r.id <> ${actor}
        AND ${visibleUser('r')}
        AND coalesce((SELECT p.in_app FROM notification_preferences p
                      WHERE p.user_id = r.id AND p.type = ${event.type}::text), TRUE)
        AND NOT EXISTS (SELECT 1 FROM blocks b
                        WHERE (b.blocker_id = r.id AND b.blocked_id = ${actor})
                           OR (b.blocker_id = ${actor} AND b.blocked_id = r.id))
        AND NOT EXISTS (SELECT 1 FROM mutes mu WHERE mu.muter_id = r.id AND mu.muted_id = ${actor})
      ${conflict}
      RETURNING id
    `);
    if (upserted.rows.length === 0) return;
    // The person joins the notification and the counter follows (a second statement:
    // one statement may not change the same row twice).
    await db.execute(sql`
      WITH added AS (
        INSERT INTO notification_actors (notification_id, actor_id)
        SELECT x, ${actor} FROM unnest(${sql.param(upserted.rows.map((row) => row.id))}::uuid[]) AS x
        ON CONFLICT DO NOTHING
        RETURNING notification_id)
      UPDATE notifications n SET actor_count = n.actor_count + 1
      FROM added WHERE n.id = added.notification_id
    `);
  },

  /**
   * Takes one person out of the notifications about a subject (an unlike, an
   * unfollow, a withdrawn request); a notification left with nobody is deleted.
   * Idempotent. `entityId` is what `notify` was given as the entity.
   */
  async retract(
    db: DbExecutor,
    event: { type: NotificationType; entityId: string; actorId: string },
  ): Promise<void> {
    const left = await db.execute<{ id: string; actor_count: number }>(sql`
      WITH removed AS (
        DELETE FROM notification_actors na USING notifications n
        WHERE na.notification_id = n.id AND n.entity_id = ${event.entityId}::uuid
          AND n.type = ${event.type}::text AND na.actor_id = ${event.actorId}::uuid
        RETURNING na.notification_id)
      UPDATE notifications n SET actor_count = greatest(n.actor_count - 1, 0)
      FROM removed WHERE n.id = removed.notification_id
      RETURNING n.id, n.actor_count
    `);
    await notificationRepository.deleteEmpty(
      db,
      left.rows.filter((row) => row.actor_count === 0).map((row) => row.id),
    );
  },

  async deleteEmpty(db: DbExecutor, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await db.execute(sql`
      DELETE FROM notifications WHERE id = ANY(${sql.param(ids)}::uuid[]) AND actor_count = 0
    `);
  },

  /** Removes every notification about a subject that is gone (a review, a list, a comment). */
  async removeBySubject(db: DbExecutor, entityId: string): Promise<void> {
    await db.execute(sql`DELETE FROM notifications WHERE entity_id = ${entityId}::uuid`);
  },

  // Follows ────────────────────────────────────────────────────────────────────

  followed: (db: DbExecutor, followerId: string, followeeId: string) =>
    notificationRepository.notify(db, {
      type: 'follow',
      recipientIds: [followeeId],
      actorId: followerId,
      entity: { type: 'user', id: followeeId },
      group: 'follow',
    }),

  unfollowed: (db: DbExecutor, followerId: string, followeeId: string) =>
    notificationRepository.retract(db, {
      type: 'follow',
      entityId: followeeId,
      actorId: followerId,
    }),

  followRequested: (db: DbExecutor, requesterId: string, followeeId: string) =>
    notificationRepository.notify(db, {
      type: 'follow_request',
      recipientIds: [followeeId],
      actorId: requesterId,
      entity: { type: 'user', id: followeeId },
      dedupe: `follow_request:${requesterId}`,
    }),

  /** The request was answered or withdrawn: it is no longer news to the person asked. */
  followRequestEnded: (db: DbExecutor, requesterId: string, followeeId: string) =>
    notificationRepository.retract(db, {
      type: 'follow_request',
      entityId: followeeId,
      actorId: requesterId,
    }),

  /** Every pending request to a person was accepted at once (they stopped asking for approval). */
  async followRequestsCleared(db: DbExecutor, followeeId: string): Promise<void> {
    await db.execute(sql`
      DELETE FROM notifications WHERE recipient_id = ${followeeId}::uuid AND type = 'follow_request'
    `);
  },

  /** Requests were approved: the people who asked hear of it (again, if they asked before). */
  followAccepted: (db: DbExecutor, followeeId: string, requesterIds: string[]) =>
    notificationRepository.notify(db, {
      type: 'follow_accepted',
      recipientIds: requesterIds,
      actorId: followeeId,
      entity: { type: 'user', id: followeeId },
      dedupe: `follow_accepted:${followeeId}`,
      renew: true,
    }),

  // Likes and saves ────────────────────────────────────────────────────────────

  reviewLiked: (db: DbExecutor, likerId: string, reviewId: string, authorId: string) =>
    notificationRepository.notify(db, {
      type: 'review_like',
      recipientIds: [authorId],
      actorId: likerId,
      entity: { type: 'review', id: reviewId },
      group: `review_like:${reviewId}`,
    }),

  reviewUnliked: (db: DbExecutor, likerId: string, reviewId: string) =>
    notificationRepository.retract(db, {
      type: 'review_like',
      entityId: reviewId,
      actorId: likerId,
    }),

  listLiked: (db: DbExecutor, likerId: string, listId: string, ownerId: string) =>
    notificationRepository.notify(db, {
      type: 'list_like',
      recipientIds: [ownerId],
      actorId: likerId,
      entity: { type: 'list', id: listId },
      group: `list_like:${listId}`,
    }),

  listUnliked: (db: DbExecutor, likerId: string, listId: string) =>
    notificationRepository.retract(db, { type: 'list_like', entityId: listId, actorId: likerId }),

  listSaved: (db: DbExecutor, saverId: string, listId: string, ownerId: string) =>
    notificationRepository.notify(db, {
      type: 'list_save',
      recipientIds: [ownerId],
      actorId: saverId,
      entity: { type: 'list', id: listId },
      group: `list_save:${listId}`,
    }),

  listUnsaved: (db: DbExecutor, saverId: string, listId: string) =>
    notificationRepository.retract(db, { type: 'list_save', entityId: listId, actorId: saverId }),

  commentLiked: (db: DbExecutor, likerId: string, commentId: string, authorId: string) =>
    notificationRepository.notify(db, {
      type: 'comment_like',
      recipientIds: [authorId],
      actorId: likerId,
      entity: { type: 'comment', id: commentId },
      group: `comment_like:${commentId}`,
    }),

  commentUnliked: (db: DbExecutor, likerId: string, commentId: string) =>
    notificationRepository.retract(db, {
      type: 'comment_like',
      entityId: commentId,
      actorId: likerId,
    }),

  activityLiked: (db: DbExecutor, likerId: string, activityId: string, actorId: string) =>
    notificationRepository.notify(db, {
      type: 'activity_like',
      recipientIds: [actorId],
      actorId: likerId,
      entity: { type: 'activity', id: activityId },
      group: `activity_like:${activityId}`,
    }),

  activityUnliked: (db: DbExecutor, likerId: string, activityId: string) =>
    notificationRepository.retract(db, {
      type: 'activity_like',
      entityId: activityId,
      actorId: likerId,
    }),

  // Conversation ───────────────────────────────────────────────────────────────

  /** A comment on someone's review or list, or a reply to someone's comment. */
  commented: (
    db: DbExecutor,
    event: { type: 'comment' | 'reply'; commentId: string; authorId: string; recipientId: string },
  ) =>
    notificationRepository.notify(db, {
      type: event.type,
      recipientIds: [event.recipientId],
      actorId: event.authorId,
      entity: { type: 'comment', id: event.commentId },
      dedupe: `comment:${event.commentId}`,
    }),

  /** People named in a comment. A person who already heard of the comment (a reply, a comment) is not told twice. */
  mentionedInComment: (
    db: DbExecutor,
    event: { commentId: string; authorId: string; recipientIds: string[] },
  ) =>
    notificationRepository.notify(db, {
      type: 'mention',
      recipientIds: event.recipientIds,
      actorId: event.authorId,
      entity: { type: 'comment', id: event.commentId },
      dedupe: `comment:${event.commentId}`,
    }),

  mentionedInDiscussion: (
    db: DbExecutor,
    event: { discussionId: string; authorId: string; recipientIds: string[] },
  ) =>
    notificationRepository.notify(db, {
      type: 'mention',
      recipientIds: event.recipientIds,
      actorId: event.authorId,
      entity: { type: 'discussion', id: event.discussionId },
      dedupe: `discussion:${event.discussionId}`,
    }),

  mentionedInReview: (
    db: DbExecutor,
    event: { reviewId: string; authorId: string; recipientIds: string[] },
  ) =>
    notificationRepository.notify(db, {
      type: 'mention',
      recipientIds: event.recipientIds,
      actorId: event.authorId,
      entity: { type: 'review', id: event.reviewId },
      dedupe: `review:${event.reviewId}`,
    }),

  /**
   * A moderators' decision about the recipient. It has no person behind it and
   * no preference, block or mute applies: a person is always told what was done
   * to their account or their things (and a banned one can read it if unbanned).
   */
  async moderated(db: DbExecutor, actionId: string, recipientId: string): Promise<void> {
    await db.execute(sql`
      INSERT INTO notifications (recipient_id, type, entity_type, entity_id, dedupe_key)
      SELECT u.id, 'moderation', 'moderation_action', ${actionId}::uuid, ${`moderation:${actionId}`}::text
      FROM users u WHERE u.id = ${recipientId}::uuid
      ON CONFLICT (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    `);
  },

  // ── Reads ──────────────────────────────────────────────────────────────────

  /**
   * One page, newest first by `(bumped_at, id)`: the recipient's notifications
   * whose subject they can still open and that still have a person they can
   * see. The ordering names `NULLS LAST` because that is how the index is declared.
   */
  async page(
    db: DbExecutor,
    params: {
      viewerId: string;
      unreadOnly: boolean;
      after: NotificationCursor | null;
      limit: number;
    },
  ): Promise<NotificationRow[]> {
    const { viewerId, unreadOnly, after, limit } = params;
    const result = await db.execute<NotificationRow>(sql`
      SELECT n.id, n.type, n.entity_type, n.entity_id, n.actor_count,
             (n.read_at IS NOT NULL) AS read, ${ISO(sql`n.bumped_at`)} AS bumped_at,
             act.ids AS actor_ids
      FROM notifications n
      ${latestActors(viewerId)}
      WHERE n.recipient_id = ${viewerId} AND (cardinality(act.ids) > 0 OR n.type = 'moderation')
        ${unreadOnly ? sql`AND n.read_at IS NULL` : sql``}
        ${after ? sql`AND (n.bumped_at, n.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
        AND ${subjectOpenTo(viewerId)}
      ORDER BY n.bumped_at DESC NULLS LAST, n.id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** How many unread notifications the viewer would see, counting up to `cap + 1`. */
  async unreadCount(db: DbExecutor, viewerId: string, cap: number): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM (
        SELECT 1 FROM notifications n
        WHERE n.recipient_id = ${viewerId} AND n.read_at IS NULL
          AND (n.type = 'moderation'
               OR EXISTS (SELECT 1 FROM notification_actors na JOIN users au ON au.id = na.actor_id
                          WHERE na.notification_id = n.id AND ${actorShownTo(viewerId)}))
          AND ${subjectOpenTo(viewerId)}
        LIMIT ${cap + 1}
      ) shown
    `);
    return result.rows[0]!.n;
  },

  /**
   * Marks the recipient's own notifications read: the listed ones, or every
   * unread one that was last bumped no later than `upTo` (milliseconds, as the
   * API shows times). Someone else's ids are not touched.
   */
  async markRead(
    db: DbExecutor,
    userId: string,
    target: { ids: string[] } | { upTo: string | null },
  ): Promise<number> {
    const which =
      'ids' in target
        ? sql`AND id = ANY(${sql.param(target.ids)}::uuid[])`
        : target.upTo
          ? sql`AND date_trunc('milliseconds', bumped_at) <= ${target.upTo}::timestamptz`
          : sql``;
    const result = await db.execute(sql`
      UPDATE notifications SET read_at = now()
      WHERE recipient_id = ${userId} AND read_at IS NULL ${which}
    `);
    return result.rowCount ?? 0;
  },

  // Subjects ───────────────────────────────────────────────────────────────────

  async reviewRefs(db: DbExecutor, ids: string[]): Promise<ReviewRefRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<ReviewRefRow>(sql`
      SELECT id, user_id, media_id FROM reviews WHERE id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  async listRefs(db: DbExecutor, ids: string[]): Promise<ListRefRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<ListRefRow>(sql`
      SELECT id, slug, title, owner_id FROM lists WHERE id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  async commentRefs(db: DbExecutor, ids: string[]): Promise<CommentRefRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<CommentRefRow>(sql`
      SELECT c.id, c.body, c.review_id, c.list_id, c.discussion_id,
             coalesce(r.contains_spoilers, d.contains_spoilers, FALSE) AS spoiler
      FROM comments c
      LEFT JOIN reviews r ON r.id = c.review_id
      LEFT JOIN discussions d ON d.id = c.discussion_id
      WHERE c.id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  async discussionRefs(db: DbExecutor, ids: string[]): Promise<DiscussionRefRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<DiscussionRefRow>(sql`
      SELECT id, title, author_id, media_id, person_id FROM discussions
      WHERE id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  async decisionRefs(db: DbExecutor, ids: string[]): Promise<DecisionRefRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<DecisionRefRow>(sql`
      SELECT a.id, a.action, a.entity_type, a.category, a.message,
             CASE WHEN a.expires_at IS NULL THEN NULL ELSE ${ISO(sql`a.expires_at`)} END AS expires_at,
             a.subject
      FROM moderation_actions a WHERE a.id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  async activityRefs(db: DbExecutor, ids: string[]): Promise<ActivityRefRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<ActivityRefRow>(sql`
      SELECT id, verb, media_id FROM activities WHERE id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  // ── Preferences ────────────────────────────────────────────────────────────

  async preferences(
    db: DbExecutor,
    userId: string,
  ): Promise<Array<{ type: NotificationType; in_app: boolean }>> {
    const result = await db.execute<{ type: NotificationType; in_app: boolean }>(sql`
      SELECT type, in_app FROM notification_preferences WHERE user_id = ${userId}
    `);
    return result.rows;
  },

  async savePreferences(
    db: DbExecutor,
    userId: string,
    items: Array<{ type: NotificationType; inApp: boolean }>,
  ): Promise<void> {
    await db.execute(sql`
      INSERT INTO notification_preferences (user_id, type, in_app)
      SELECT ${userId}::uuid, x.type, x.in_app
      FROM unnest(${sql.param(items.map((item) => item.type))}::text[],
                  ${sql.param(items.map((item) => item.inApp))}::boolean[]) AS x(type, in_app)
      ON CONFLICT (user_id, type) DO UPDATE SET in_app = EXCLUDED.in_app, updated_at = now()
    `);
  },

  // ── Maintenance ────────────────────────────────────────────────────────────

  /**
   * Nightly: drops read notifications past `readDays` and anything past
   * `maxDays`, and the ones whose subject or people are gone (reads hide those
   * already; this keeps the table honest), and repairs the people counters.
   */
  async maintain(
    db: DbExecutor,
    options: { readDays: number; maxDays: number },
  ): Promise<{ removed: number; repaired: number }> {
    const gone = (where: SQL) => db.execute(sql`DELETE FROM notifications n WHERE ${where}`);
    const results = [
      await gone(
        sql`n.read_at IS NOT NULL AND n.read_at < now() - make_interval(days => ${options.readDays})`,
      ),
      await gone(sql`n.bumped_at < now() - make_interval(days => ${options.maxDays})`),
      await gone(sql`n.entity_type = 'review'
        AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.id = n.entity_id AND r.deleted_at IS NULL)`),
      await gone(sql`n.entity_type = 'list'
        AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = n.entity_id)`),
      await gone(sql`n.entity_type = 'comment' AND NOT EXISTS (
        SELECT 1 FROM comments c
        LEFT JOIN reviews r ON r.id = c.review_id
        LEFT JOIN discussions d ON d.id = c.discussion_id
        WHERE c.id = n.entity_id AND c.deleted_at IS NULL
          AND (c.review_id IS NULL OR r.deleted_at IS NULL)
          AND (c.discussion_id IS NULL OR d.deleted_at IS NULL))`),
      await gone(sql`n.entity_type = 'discussion' AND NOT EXISTS (
        SELECT 1 FROM discussions d WHERE d.id = n.entity_id AND d.deleted_at IS NULL)`),
      await gone(sql`n.entity_type = 'activity'
        AND NOT EXISTS (SELECT 1 FROM activities a WHERE a.id = n.entity_id)`),
      await gone(sql`n.entity_type = 'moderation_action'
        AND NOT EXISTS (SELECT 1 FROM moderation_actions a WHERE a.id = n.entity_id)`),
      // A moderators' notice has no people; every other notification does.
      await gone(sql`n.type <> 'moderation'
        AND NOT EXISTS (SELECT 1 FROM notification_actors na WHERE na.notification_id = n.id)`),
    ];
    const repaired = await db.execute(sql`
      UPDATE notifications n SET actor_count = c.n
      FROM (SELECT n2.id,
                   (SELECT count(*) FROM notification_actors na WHERE na.notification_id = n2.id)::int AS n
            FROM notifications n2) c
      WHERE n.id = c.id AND n.actor_count <> c.n
    `);
    return {
      removed: results.reduce((sum, result) => sum + (result.rowCount ?? 0), 0),
      repaired: repaired.rowCount ?? 0,
    };
  },

  /**
   * Before accounts are erased: they leave the notifications of other people
   * (a notification left with nobody is deleted); their own notifications go
   * with them by cascade.
   */
  async releaseUsers(db: DbExecutor, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    const left = await db.execute<{ id: string; actor_count: number }>(sql`
      WITH removed AS (
        DELETE FROM notification_actors WHERE actor_id = ANY(${sql.param(userIds)}::uuid[])
        RETURNING notification_id),
      per AS (SELECT notification_id, count(*)::int AS n FROM removed GROUP BY notification_id)
      UPDATE notifications n SET actor_count = greatest(n.actor_count - per.n, 0)
      FROM per WHERE n.id = per.notification_id
      RETURNING n.id, n.actor_count
    `);
    await notificationRepository.deleteEmpty(
      db,
      left.rows.filter((row) => row.actor_count === 0).map((row) => row.id),
    );
  },
};
