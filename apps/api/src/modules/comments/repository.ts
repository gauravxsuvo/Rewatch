import type { ModerationState } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { profileVisibleTo, SETTINGS_JOIN } from '../social/visibility-sql';

/** What a comment hangs under: a review, a list or a discussion. */
export type CommentSubject = { kind: 'review' | 'list' | 'discussion'; id: string };

/** The comment's subject, from its three nullable foreign keys (exactly one is set). */
export function subjectOf(row: {
  review_id: string | null;
  list_id: string | null;
  discussion_id: string | null;
}): CommentSubject {
  if (row.review_id) return { kind: 'review', id: row.review_id };
  if (row.list_id) return { kind: 'list', id: row.list_id };
  return { kind: 'discussion', id: row.discussion_id! };
}

const SUBJECT_COLUMN = {
  review: sql`c.review_id`,
  list: sql`c.list_id`,
  discussion: sql`c.discussion_id`,
};

/** A comment as a viewer sees it, joined with its author. */
export type CommentRow = {
  id: string;
  review_id: string | null;
  list_id: string | null;
  discussion_id: string | null;
  parent_id: string | null;
  author_id: string;
  body: string;
  deleted: boolean;
  /** Anything but `visible` reaches its author, or any reader as a placeholder when replies hang under it. */
  moderation_state: ModerationState;
  like_count: number;
  liked_by_me: boolean;
  reply_count: number;
  /** UTC ISO 8601, microsecond precision. */
  created_at: string;
  edited_at: string | null;
  username: string;
  display_name: string | null;
  avatar_key: string | null;
};

export type CommentCursor = { at: string; id: string };

const ISO = (column: SQL) =>
  sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * Replies the viewer can see under `c`: live, shown, by an author who exists
 * for the viewer. (The inner `u` and `s` shadow the outer ones.)
 */
function visibleReplies(viewerId: string | null): SQL {
  return sql`
    SELECT count(*)::int AS n FROM comments rc
    JOIN users u ON u.id = rc.author_id
    ${SETTINGS_JOIN}
    WHERE rc.parent_id = c.id AND rc.deleted_at IS NULL AND rc.moderation_state = 'visible'
      AND ${profileVisibleTo(viewerId)}`;
}

function selectComments(viewerId: string | null): SQL {
  return sql`
    SELECT c.id, c.review_id, c.list_id, c.discussion_id, c.parent_id, c.author_id, c.body, (c.deleted_at IS NOT NULL) AS deleted,
      c.moderation_state, c.like_count,
      ${
        viewerId
          ? sql`EXISTS (SELECT 1 FROM comment_likes cl WHERE cl.comment_id = c.id AND cl.user_id = ${viewerId})`
          : sql`FALSE`
      } AS liked_by_me,
      rep.n AS reply_count,
      ${ISO(sql`c.created_at`)} AS created_at,
      CASE WHEN c.edited_at IS NULL THEN NULL ELSE ${ISO(sql`c.edited_at`)} END AS edited_at,
      u.username, p.display_name, p.avatar_key
    FROM comments c
    JOIN users u ON u.id = c.author_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    ${SETTINGS_JOIN}
    CROSS JOIN LATERAL (${visibleReplies(viewerId)}) rep`;
}

export const commentsRepository = {
  /** A live comment the viewer may see (its review or list is checked separately). */
  async visible(
    db: DbExecutor,
    viewerId: string | null,
    id: string,
  ): Promise<
    | {
        id: string;
        review_id: string | null;
        list_id: string | null;
        discussion_id: string | null;
        parent_id: string | null;
        author_id: string;
      }
    | undefined
  > {
    const result = await db.execute<{
      id: string;
      review_id: string | null;
      list_id: string | null;
      discussion_id: string | null;
      parent_id: string | null;
      author_id: string;
    }>(sql`
      SELECT c.id, c.review_id, c.list_id, c.discussion_id, c.parent_id, c.author_id
      FROM comments c
      JOIN users u ON u.id = c.author_id
      ${SETTINGS_JOIN}
      WHERE c.id = ${id} AND c.deleted_at IS NULL AND c.moderation_state = 'visible'
        AND ${profileVisibleTo(viewerId)}
    `);
    return result.rows[0];
  },

  /** A top-level comment, even a deleted or moderated one (its replies live on). */
  async topLevel(
    db: DbExecutor,
    id: string,
  ): Promise<
    | {
        id: string;
        review_id: string | null;
        list_id: string | null;
        discussion_id: string | null;
      }
    | undefined
  > {
    const result = await db.execute<{
      id: string;
      review_id: string | null;
      list_id: string | null;
      discussion_id: string | null;
    }>(sql`
      SELECT id, review_id, list_id, discussion_id FROM comments
      WHERE id = ${id} AND parent_id IS NULL
    `);
    return result.rows[0];
  },

  async findOne(
    db: DbExecutor,
    viewerId: string | null,
    id: string,
  ): Promise<CommentRow | undefined> {
    const result = await db.execute<CommentRow>(
      sql`${selectComments(viewerId)} WHERE c.id = ${id}`,
    );
    return result.rows[0];
  },

  /**
   * Top-level comments of a review or list, oldest first. A deleted one stays
   * when it still has replies, as a placeholder; so does one moderators acted on
   * (its author reads it with a notice, replies or not); one by an author the
   * viewer cannot see is left out.
   */
  async pageOfSubject(
    db: DbExecutor,
    viewerId: string | null,
    subject: CommentSubject,
    options: { after: CommentCursor | null; limit: number },
  ): Promise<CommentRow[]> {
    const { after, limit } = options;
    const result = await db.execute<CommentRow>(sql`
      ${selectComments(viewerId)}
      WHERE ${SUBJECT_COLUMN[subject.kind]} = ${subject.id} AND c.parent_id IS NULL
        AND ((c.deleted_at IS NULL AND c.moderation_state = 'visible' AND ${profileVisibleTo(viewerId)})
             OR (c.deleted_at IS NULL AND c.moderation_state <> 'visible'
                 AND (${viewerId ? sql`c.author_id = ${viewerId}::uuid OR ` : sql``}rep.n > 0))
             OR (c.deleted_at IS NOT NULL AND rep.n > 0))
        ${after ? sql`AND (c.created_at, c.id) > (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY c.created_at ASC, c.id ASC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  async pageOfReplies(
    db: DbExecutor,
    viewerId: string | null,
    parentId: string,
    options: { after: CommentCursor | null; limit: number },
  ): Promise<CommentRow[]> {
    const { after, limit } = options;
    const result = await db.execute<CommentRow>(sql`
      ${selectComments(viewerId)}
      WHERE c.parent_id = ${parentId} AND c.deleted_at IS NULL
        AND ((c.moderation_state = 'visible' AND ${profileVisibleTo(viewerId)})
             ${viewerId ? sql`OR (c.moderation_state <> 'visible' AND c.author_id = ${viewerId}::uuid)` : sql``})
        ${after ? sql`AND (c.created_at, c.id) > (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY c.created_at ASC, c.id ASC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  // ── Writes ─────────────────────────────────────────────────────────────────

  async insert(
    db: DbExecutor,
    comment: {
      authorId: string;
      subject: CommentSubject;
      parentId: string | null;
      body: string;
    },
  ): Promise<string> {
    const { subject } = comment;
    const result = await db.execute<{ id: string }>(sql`
      INSERT INTO comments (author_id, review_id, list_id, discussion_id, parent_id, body)
      VALUES (${comment.authorId},
              ${subject.kind === 'review' ? subject.id : null}::uuid,
              ${subject.kind === 'list' ? subject.id : null}::uuid,
              ${subject.kind === 'discussion' ? subject.id : null}::uuid,
              ${comment.parentId}, ${comment.body})
      RETURNING id
    `);
    return result.rows[0]!.id;
  },

  /** The author's live comment, whatever its moderation state, locked for an edit (the service refuses moderated ones). */
  async lockOwnLive(
    db: DbExecutor,
    authorId: string,
    id: string,
  ): Promise<{ id: string; body: string; moderation_state: ModerationState } | undefined> {
    const result = await db.execute<{
      id: string;
      body: string;
      moderation_state: ModerationState;
    }>(sql`
      SELECT id, body, moderation_state FROM comments
      WHERE id = ${id} AND author_id = ${authorId} AND deleted_at IS NULL
      FOR UPDATE
    `);
    return result.rows[0];
  },

  async updateBody(db: DbExecutor, id: string, body: string, edited: boolean): Promise<void> {
    await db.execute(sql`
      UPDATE comments SET body = ${body}, edited_at = CASE WHEN ${edited} THEN now() ELSE edited_at END
      WHERE id = ${id}
    `);
  },

  /** A comment with what deleting it needs to know, locked. */
  async lockForDelete(
    db: DbExecutor,
    id: string,
  ): Promise<
    | {
        id: string;
        review_id: string | null;
        list_id: string | null;
        discussion_id: string | null;
        author_id: string;
        deleted: boolean;
        moderation_state: ModerationState;
        /** Who may delete anything under the review or list (none for a discussion: its author does not moderate it). */
        subject_owner_id: string | null;
        subject_live: boolean;
      }
    | undefined
  > {
    const result = await db.execute<{
      id: string;
      review_id: string | null;
      list_id: string | null;
      discussion_id: string | null;
      author_id: string;
      deleted: boolean;
      moderation_state: ModerationState;
      subject_owner_id: string | null;
      subject_live: boolean;
    }>(sql`
      SELECT c.id, c.review_id, c.list_id, c.discussion_id, c.author_id, (c.deleted_at IS NOT NULL) AS deleted,
        c.moderation_state,
        coalesce(r.user_id, l.owner_id) AS subject_owner_id,
        (r.id IS NULL OR r.deleted_at IS NULL) AS subject_live
      FROM comments c
      LEFT JOIN reviews r ON r.id = c.review_id
      LEFT JOIN lists l ON l.id = c.list_id
      WHERE c.id = ${id}
      FOR UPDATE OF c
    `);
    return result.rows[0];
  },

  /** Deletes the comment: the row stays so replies keep their place, the text goes now. */
  async softDelete(db: DbExecutor, id: string): Promise<void> {
    await db.execute(sql`UPDATE comments SET deleted_at = now(), body = '' WHERE id = ${id}`);
  },

  /**
   * Moves the comment count of what a thread hangs under. A new reply to a
   * discussion (`bump`) also makes the discussion the most recently active.
   */
  async adjustCommentCount(
    db: DbExecutor,
    subject: CommentSubject,
    delta: 1 | -1,
    options: { bump?: boolean } = {},
  ): Promise<void> {
    if (subject.kind === 'review') {
      await db.execute(sql`
        UPDATE reviews SET comment_count = greatest(comment_count + ${delta}, 0) WHERE id = ${subject.id}
      `);
    } else if (subject.kind === 'discussion') {
      await db.execute(sql`
        UPDATE discussions SET reply_count = greatest(reply_count + ${delta}, 0),
          last_activity_at = CASE WHEN ${options.bump === true} THEN greatest(last_activity_at, now())
                                  ELSE last_activity_at END
        WHERE id = ${subject.id}::uuid
      `);
    } else {
      await db.execute(sql`
        UPDATE lists SET comment_count = greatest(comment_count + ${delta}, 0) WHERE id = ${subject.id}
      `);
    }
  },

  // ── Likes ──────────────────────────────────────────────────────────────────

  async addLike(
    db: DbExecutor,
    commentId: string,
    userId: string,
  ): Promise<{ likeCount: number; added: boolean }> {
    const inserted = await db.execute(sql`
      INSERT INTO comment_likes (comment_id, user_id) VALUES (${commentId}, ${userId})
      ON CONFLICT DO NOTHING
    `);
    const added = (inserted.rowCount ?? 0) > 0;
    const result = await db.execute<{ like_count: number }>(sql`
      UPDATE comments SET like_count = greatest(like_count + ${added ? 1 : 0}, 0)
      WHERE id = ${commentId} RETURNING like_count
    `);
    return { likeCount: result.rows[0]!.like_count, added };
  },

  async removeLike(
    db: DbExecutor,
    commentId: string,
    userId: string,
  ): Promise<{ likeCount: number; removed: boolean } | undefined> {
    const deleted = await db.execute(sql`
      DELETE FROM comment_likes WHERE comment_id = ${commentId} AND user_id = ${userId}
    `);
    const removed = (deleted.rowCount ?? 0) > 0;
    const result = await db.execute<{ like_count: number }>(sql`
      UPDATE comments SET like_count = greatest(like_count - ${removed ? 1 : 0}, 0)
      WHERE id = ${commentId} AND deleted_at IS NULL RETURNING like_count
    `);
    const row = result.rows[0];
    return row ? { likeCount: row.like_count, removed } : undefined;
  },
};
