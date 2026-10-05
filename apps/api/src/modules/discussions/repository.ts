import type { DiscussionHubKind, DiscussionSort, ModerationState } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { profileVisibleTo, SETTINGS_JOIN } from '../social/visibility-sql';

/** A discussion as a viewer sees it: joined with its author and what the viewer may know of them. */
export type DiscussionRow = {
  id: string;
  author_id: string;
  media_id: string | null;
  person_id: string | null;
  title: string;
  /** Empty in lists: only the discussion's own page needs the text. */
  body: string;
  contains_spoilers: boolean;
  spoiler_through_media_id: string | null;
  vote_count: number;
  reply_count: number;
  /** Anything but `visible` only ever reaches the author (`readableBy`). */
  moderation_state: ModerationState;
  pinned: boolean;
  locked: boolean;
  locked_by_staff: boolean;
  /** UTC ISO 8601, microsecond precision. */
  created_at: string;
  last_activity_at: string;
  edited_at: string | null;
  voted_by_me: boolean;
  username: string;
  display_name: string | null;
  avatar_key: string | null;
};

/** A discussion row locked for a change, whoever wrote it and whatever its state. */
export type LockedDiscussion = {
  id: string;
  author_id: string;
  media_id: string | null;
  person_id: string | null;
  subject_id: string;
  title: string;
  body: string;
  contains_spoilers: boolean;
  spoiler_through_media_id: string | null;
  moderation_state: ModerationState;
  locked: boolean;
  locked_by_staff: boolean;
  pinned: boolean;
  deleted: boolean;
};

export type DiscussionCursor = { at?: string; votes?: number; id: string };

const ISO = (column: SQL) =>
  sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** The subject of a discussion is a work or a person: `m` = media, `pe` = people. */
const SUBJECT_JOINS = sql`
    LEFT JOIN media m ON m.id = d.media_id
    LEFT JOIN people pe ON pe.id = d.person_id`;

/** The work or person it is about still stands on its own: not merged away, not hidden as adult. */
const SUBJECT_OPEN = sql`(d.person_id IS NULL OR pe.merged_into_id IS NULL)
    AND (d.media_id IS NULL OR (m.merged_into_id IS NULL AND NOT m.is_adult))`;

/** The columns of a discussion row; the author's come from `author` (an alias holding the profile columns). */
function columns(viewerId: string | null, options: { body: boolean }, author: 'u' | 'au'): SQL {
  const names =
    author === 'u'
      ? sql`u.username, p.display_name, p.avatar_key`
      : sql`au.username, au.display_name, au.avatar_key`;
  return sql`
    SELECT d.id, d.author_id, d.media_id, d.person_id,
      d.title, ${options.body ? sql`d.body` : sql`''::text`} AS body,
      d.contains_spoilers, d.spoiler_through_media_id, d.vote_count, d.reply_count,
      d.moderation_state, (d.pinned_at IS NOT NULL) AS pinned, (d.locked_at IS NOT NULL) AS locked,
      d.locked_by_staff,
      ${ISO(sql`d.created_at`)} AS created_at,
      ${ISO(sql`d.last_activity_at`)} AS last_activity_at,
      CASE WHEN d.edited_at IS NULL THEN NULL ELSE ${ISO(sql`d.edited_at`)} END AS edited_at,
      ${
        viewerId
          ? sql`EXISTS (SELECT 1 FROM discussion_votes v WHERE v.discussion_id = d.id AND v.user_id = ${viewerId}::uuid)`
          : sql`FALSE`
      } AS voted_by_me,
      ${names}`;
}

/** Selects and joins for reads by id; `d` = discussions, `u` = author, `s` = settings. */
function selectDiscussions(viewerId: string | null, options: { body: boolean }): SQL {
  return sql`
    ${columns(viewerId, options, 'u')}
    FROM discussions d
    JOIN users u ON u.id = d.author_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    ${SETTINGS_JOIN}
    ${SUBJECT_JOINS}`;
}

/**
 * For the lists: the discussions come in the order of their index, and the checks on the author
 * and on the subject are made one candidate at a time (`LATERAL … OFFSET 0` cannot be flattened),
 * so the query stops after a page instead of starting from the people table and sorting
 * everything. The same rules as `visibleTo`: `au` is the author the viewer may see, `sub` the work
 * or person it is about (`media_kind` narrows the community page).
 */
function selectListed(viewerId: string | null): SQL {
  return sql`
    ${columns(viewerId, { body: false }, 'au')}
    FROM discussions d
    CROSS JOIN LATERAL (
      SELECT u.username, p.display_name, p.avatar_key
      FROM users u
      LEFT JOIN user_profiles p ON p.user_id = u.id
      ${SETTINGS_JOIN}
      WHERE u.id = d.author_id AND ${profileVisibleTo(viewerId)}
      OFFSET 0
    ) au
    CROSS JOIN LATERAL (
      SELECT m.kind AS media_kind
      FROM (SELECT 1) one
      LEFT JOIN media m ON m.id = d.media_id
      LEFT JOIN people pe ON pe.id = d.person_id
      WHERE ${SUBJECT_OPEN}
      OFFSET 0
    ) sub`;
}

/** The rows of a list: live and shown (the author and the subject are checked by `selectListed`). */
const LISTED = sql`d.deleted_at IS NULL AND d.moderation_state = 'visible'`;

/** Discussions that exist for the viewer: live, shown, by an author the viewer may see, about something that stands. */
function visibleTo(viewerId: string | null): SQL {
  return sql`d.deleted_at IS NULL AND d.moderation_state = 'visible' AND ${SUBJECT_OPEN}
    AND ${profileVisibleTo(viewerId)}`;
}

/**
 * As `visibleTo`, and the author can always read their own discussion, whatever
 * moderation says: they get it with a notice. Only for reads that serve the
 * author themselves; votes, replies, reports, lists and notifications stay on `visibleTo`.
 */
function readableBy(viewerId: string | null): SQL {
  return viewerId
    ? sql`d.deleted_at IS NULL AND (d.moderation_state = 'visible' OR d.author_id = ${viewerId}::uuid)
        AND ${SUBJECT_OPEN} AND ${profileVisibleTo(viewerId)}`
    : visibleTo(viewerId);
}

/** The keyset condition and order of one sort; every column is declared `DESC NULLS LAST` in the indexes. */
function ordering(
  sort: DiscussionSort,
  after: DiscussionCursor | null,
): { keyset: SQL; order: SQL } {
  switch (sort) {
    case 'active':
      return {
        keyset: after
          ? sql`AND (d.last_activity_at, d.id) < (${after.at}::timestamptz, ${after.id}::uuid)`
          : sql``,
        order: sql`d.last_activity_at DESC NULLS LAST, d.id DESC NULLS LAST`,
      };
    case 'new':
      return {
        keyset: after
          ? sql`AND (d.created_at, d.id) < (${after.at}::timestamptz, ${after.id}::uuid)`
          : sql``,
        order: sql`d.created_at DESC NULLS LAST, d.id DESC NULLS LAST`,
      };
    case 'top':
      return {
        keyset: after
          ? sql`AND (d.vote_count, d.created_at, d.id) <
              (${after.votes ?? 0}::int, ${after.at}::timestamptz, ${after.id}::uuid)`
          : sql``,
        order: sql`d.vote_count DESC NULLS LAST, d.created_at DESC NULLS LAST, d.id DESC NULLS LAST`,
      };
  }
}

/** What "film", "series", "album" and "person" mean for the community page. */
function hubKind(kind: DiscussionHubKind | undefined): SQL {
  switch (kind) {
    case 'film':
      return sql`AND sub.media_kind = 'film'`;
    case 'series':
      return sql`AND sub.media_kind IN ('series', 'season', 'episode')`;
    case 'album':
      return sql`AND sub.media_kind IN ('album', 'track')`;
    case 'person':
      return sql`AND d.person_id IS NOT NULL`;
    default:
      return sql``;
  }
}

export const discussionsRepository = {
  /** The discussion as its viewer may read it (the author also reads it when moderators acted on it). */
  async find(
    db: DbExecutor,
    viewerId: string | null,
    id: string,
  ): Promise<DiscussionRow | undefined> {
    const result = await db.execute<DiscussionRow>(sql`
      ${selectDiscussions(viewerId, { body: true })} WHERE d.id = ${id}::uuid AND ${readableBy(viewerId)}
    `);
    return result.rows[0];
  },

  /** Several at once, those the viewer may see (for pages that point at discussions). */
  async findMany(db: DbExecutor, viewerId: string | null, ids: string[]): Promise<DiscussionRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<DiscussionRow>(sql`
      ${selectDiscussions(viewerId, { body: false })}
      WHERE d.id = ANY(${sql.param(ids)}::uuid[]) AND ${visibleTo(viewerId)}
    `);
    return result.rows;
  },

  /** A discussion the viewer may see, for checks that need no more than its author and state. */
  async visibleStub(
    db: DbExecutor,
    viewerId: string | null,
    id: string,
  ): Promise<
    | {
        id: string;
        author_id: string;
        locked: boolean;
        contains_spoilers: boolean;
        media_id: string | null;
        spoiler_through_media_id: string | null;
      }
    | undefined
  > {
    const result = await db.execute<{
      id: string;
      author_id: string;
      locked: boolean;
      contains_spoilers: boolean;
      media_id: string | null;
      spoiler_through_media_id: string | null;
    }>(sql`
      SELECT d.id, d.author_id, (d.locked_at IS NOT NULL) AS locked, d.contains_spoilers,
        d.media_id, d.spoiler_through_media_id
      FROM discussions d
      JOIN users u ON u.id = d.author_id
      ${SETTINGS_JOIN}
      ${SUBJECT_JOINS}
      WHERE d.id = ${id}::uuid AND ${visibleTo(viewerId)}
    `);
    return result.rows[0];
  },

  /** The pinned discussions of a work or person (at most a handful, from the pinned index). */
  async pinned(
    db: DbExecutor,
    viewerId: string | null,
    subjectId: string,
    limit: number,
  ): Promise<DiscussionRow[]> {
    const result = await db.execute<DiscussionRow>(sql`
      ${selectListed(viewerId)}
      WHERE d.subject_id = ${subjectId}::uuid AND d.pinned_at IS NOT NULL AND ${LISTED}
      ORDER BY d.pinned_at DESC NULLS LAST, d.id DESC NULLS LAST
      LIMIT ${limit}
    `);
    return result.rows;
  },

  /** A work's or person's discussions, not counting the pinned ones (read separately). */
  async pageForSubject(
    db: DbExecutor,
    viewerId: string | null,
    subjectId: string,
    options: { sort: DiscussionSort; after: DiscussionCursor | null; limit: number },
  ): Promise<DiscussionRow[]> {
    const { keyset, order } = ordering(options.sort, options.after);
    const result = await db.execute<DiscussionRow>(sql`
      ${selectListed(viewerId)}
      WHERE d.subject_id = ${subjectId}::uuid AND d.pinned_at IS NULL AND ${LISTED}
        ${keyset}
      ORDER BY ${order}
      LIMIT ${options.limit + 1}
    `);
    return result.rows;
  },

  /** The community page: every discussion the viewer may see, in one order, optionally narrowed by what it is about. */
  async pageHub(
    db: DbExecutor,
    viewerId: string | null,
    options: {
      sort: DiscussionSort;
      kind: DiscussionHubKind | undefined;
      after: DiscussionCursor | null;
      limit: number;
    },
  ): Promise<DiscussionRow[]> {
    const { keyset, order } = ordering(options.sort, options.after);
    const result = await db.execute<DiscussionRow>(sql`
      ${selectListed(viewerId)}
      WHERE ${LISTED} ${hubKind(options.kind)} ${keyset}
      ORDER BY ${order}
      LIMIT ${options.limit + 1}
    `);
    return result.rows;
  },

  // ── Writes ─────────────────────────────────────────────────────────────────

  async insert(
    db: DbExecutor,
    discussion: {
      authorId: string;
      mediaId: string | null;
      personId: string | null;
      title: string;
      body: string;
      containsSpoilers: boolean;
      spoilerThroughMediaId: string | null;
    },
  ): Promise<string> {
    const result = await db.execute<{ id: string }>(sql`
      INSERT INTO discussions (author_id, media_id, person_id, title, body, contains_spoilers,
        spoiler_through_media_id)
      VALUES (${discussion.authorId}::uuid, ${discussion.mediaId}::uuid, ${discussion.personId}::uuid,
        ${discussion.title}, ${discussion.body}, ${discussion.containsSpoilers},
        ${discussion.spoilerThroughMediaId}::uuid)
      RETURNING id
    `);
    return result.rows[0]!.id;
  },

  /** The discussion, locked for a change: whoever wrote it, whatever its state (deleted ones are flagged). */
  async lockRow(db: DbExecutor, id: string): Promise<LockedDiscussion | undefined> {
    const result = await db.execute<LockedDiscussion>(sql`
      SELECT id, author_id, media_id, person_id, subject_id, title, body, contains_spoilers,
        spoiler_through_media_id, moderation_state, (locked_at IS NOT NULL) AS locked,
        locked_by_staff, (pinned_at IS NOT NULL) AS pinned, (deleted_at IS NOT NULL) AS deleted
      FROM discussions WHERE id = ${id}::uuid
      FOR UPDATE
    `);
    return result.rows[0];
  },

  async update(
    db: DbExecutor,
    id: string,
    changes: {
      title: string;
      body: string;
      containsSpoilers: boolean;
      spoilerThroughMediaId: string | null;
      edited: boolean;
    },
  ): Promise<void> {
    await db.execute(sql`
      UPDATE discussions SET title = ${changes.title}, body = ${changes.body},
        contains_spoilers = ${changes.containsSpoilers},
        spoiler_through_media_id = ${changes.spoilerThroughMediaId}::uuid,
        edited_at = CASE WHEN ${changes.edited} THEN now() ELSE edited_at END
      WHERE id = ${id}::uuid
    `);
  },

  /** Deletes the discussion: the row stays as a tombstone, the text goes now. */
  async softDelete(db: DbExecutor, id: string): Promise<void> {
    await db.execute(sql`
      UPDATE discussions SET deleted_at = now(), title = '', body = '', pinned_at = NULL, pinned_by = NULL
      WHERE id = ${id}::uuid
    `);
  },

  /**
   * The open discussion's row, taken so that a lock (which takes it `FOR UPDATE`) cannot slip in
   * between the check and the reply: it waits for the replies under way, and a reply that starts
   * after it sees the lock. `FOR KEY SHARE` is shared by replies and compatible with the counter
   * update, so replies do not queue on one another and cannot deadlock with a moderator hiding a
   * reply (which holds that reply first, then the counter).
   */
  async lockForReply(db: DbExecutor, id: string): Promise<{ locked: boolean } | undefined> {
    const result = await db.execute<{ locked: boolean }>(sql`
      SELECT (locked_at IS NOT NULL) AS locked FROM discussions
      WHERE id = ${id}::uuid AND deleted_at IS NULL AND moderation_state = 'visible'
      FOR KEY SHARE
    `);
    return result.rows[0];
  },

  async setLocked(
    db: DbExecutor,
    id: string,
    lock: { by: string; staff: boolean } | null,
  ): Promise<void> {
    await db.execute(
      lock
        ? sql`UPDATE discussions SET locked_at = now(), locked_by = ${lock.by}::uuid,
                locked_by_staff = ${lock.staff} WHERE id = ${id}::uuid`
        : sql`UPDATE discussions SET locked_at = NULL, locked_by = NULL, locked_by_staff = FALSE
                WHERE id = ${id}::uuid`,
    );
  },

  /** Serialises the pins of one work or person, so the limit is exact. */
  async lockPins(db: DbExecutor, subjectId: string): Promise<void> {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`discussion-pins:${subjectId}`}, 0))`,
    );
  },

  /** Pinned discussions that show (live and visible) on this work or person. */
  async pinnedCount(db: DbExecutor, subjectId: string): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM discussions
      WHERE subject_id = ${subjectId}::uuid AND pinned_at IS NOT NULL AND deleted_at IS NULL
        AND moderation_state = 'visible'
    `);
    return result.rows[0]!.n;
  },

  async setPinned(db: DbExecutor, id: string, by: string | null): Promise<void> {
    await db.execute(
      by
        ? sql`UPDATE discussions SET pinned_at = now(), pinned_by = ${by}::uuid WHERE id = ${id}::uuid`
        : sql`UPDATE discussions SET pinned_at = NULL, pinned_by = NULL WHERE id = ${id}::uuid`,
    );
  },

  /** Serialises one person's starting of discussions, so the hourly cap is exact. */
  async lockAuthor(db: DbExecutor, authorId: string): Promise<void> {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`discussions:${authorId}`}, 0))`,
    );
  },

  async startedSince(db: DbExecutor, authorId: string, seconds: number): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM discussions
      WHERE author_id = ${authorId}::uuid AND created_at > now() - make_interval(secs => ${seconds})
    `);
    return result.rows[0]!.n;
  },

  // ── Votes ──────────────────────────────────────────────────────────────────

  /** Adds the vote; the count only moves if it was new. */
  async addVote(
    db: DbExecutor,
    discussionId: string,
    userId: string,
  ): Promise<{ voteCount: number; added: boolean }> {
    const inserted = await db.execute(sql`
      INSERT INTO discussion_votes (discussion_id, user_id) VALUES (${discussionId}::uuid, ${userId}::uuid)
      ON CONFLICT DO NOTHING
    `);
    const added = (inserted.rowCount ?? 0) > 0;
    const result = await db.execute<{ vote_count: number }>(sql`
      UPDATE discussions SET vote_count = greatest(vote_count + ${added ? 1 : 0}, 0)
      WHERE id = ${discussionId}::uuid RETURNING vote_count
    `);
    return { voteCount: result.rows[0]!.vote_count, added };
  },

  async removeVote(
    db: DbExecutor,
    discussionId: string,
    userId: string,
  ): Promise<{ voteCount: number; removed: boolean } | undefined> {
    const deleted = await db.execute(sql`
      DELETE FROM discussion_votes WHERE discussion_id = ${discussionId}::uuid AND user_id = ${userId}::uuid
    `);
    const removed = (deleted.rowCount ?? 0) > 0;
    const result = await db.execute<{ vote_count: number }>(sql`
      UPDATE discussions SET vote_count = greatest(vote_count - ${removed ? 1 : 0}, 0)
      WHERE id = ${discussionId}::uuid AND deleted_at IS NULL RETURNING vote_count
    `);
    const row = result.rows[0];
    return row ? { voteCount: row.vote_count, removed } : undefined;
  },

  // ── Maintenance ────────────────────────────────────────────────────────────

  /**
   * Recomputes the vote and reply counters from the rows; returns how many counters were wrong.
   * One pass, so a discussion with both counters wrong is rewritten once (each rewrite also
   * rewrites its index entries, which is where the time goes when many are wrong).
   */
  async reconcile(db: DbExecutor): Promise<number> {
    const result = await db.execute<{ repaired: number }>(sql`
      WITH changed AS (
        UPDATE discussions d SET vote_count = x.votes, reply_count = x.replies
        FROM (
          SELECT d2.id, d2.vote_count AS was_votes, d2.reply_count AS was_replies,
                 coalesce(v.n, 0) AS votes, coalesce(r.n, 0) AS replies
          FROM discussions d2
          LEFT JOIN (SELECT discussion_id, count(*)::int AS n FROM discussion_votes
                     GROUP BY discussion_id) v ON v.discussion_id = d2.id
          LEFT JOIN (SELECT discussion_id, count(*)::int AS n FROM comments
                     WHERE discussion_id IS NOT NULL AND deleted_at IS NULL
                       AND moderation_state = 'visible'
                     GROUP BY discussion_id) r ON r.discussion_id = d2.id
        ) x
        WHERE d.id = x.id AND (d.vote_count <> x.votes OR d.reply_count <> x.replies)
        RETURNING (x.was_votes <> x.votes)::int + (x.was_replies <> x.replies)::int AS wrong
      )
      SELECT coalesce(sum(wrong), 0)::int AS repaired FROM changed
    `);
    return result.rows[0]?.repaired ?? 0;
  },

  /** Removes tombstones older than `days` (their replies and votes go with them). */
  async purgeTombstones(db: DbExecutor, days: number): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM discussions
      WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => ${days})
    `);
    return result.rowCount ?? 0;
  },

  /**
   * Before accounts are erased: takes their votes and replies out of other
   * people's discussions' counters (their own discussions go with them).
   */
  async releaseUsers(db: DbExecutor, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    const ids = sql.param(userIds);
    await db.execute(sql`
      UPDATE discussions d SET vote_count = greatest(d.vote_count - x.n, 0)
      FROM (SELECT discussion_id, count(*)::int AS n FROM discussion_votes
            WHERE user_id = ANY(${ids}::uuid[]) GROUP BY discussion_id ORDER BY discussion_id) x
      WHERE d.id = x.discussion_id
    `);
    await db.execute(sql`
      UPDATE discussions d SET reply_count = greatest(d.reply_count - x.n, 0)
      FROM (SELECT discussion_id, count(*)::int AS n FROM comments
            WHERE author_id = ANY(${ids}::uuid[]) AND deleted_at IS NULL
              AND moderation_state = 'visible' AND discussion_id IS NOT NULL
            GROUP BY discussion_id ORDER BY discussion_id) x
      WHERE d.id = x.discussion_id
    `);
  },
};
