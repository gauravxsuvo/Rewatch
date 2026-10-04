import type { MediaKind, ModerationState } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { profileVisibleTo, SETTINGS_JOIN, sectionVisibleTo } from '../social/visibility-sql';

/** A review as a viewer sees it: joined with its author and what the viewer may know of them. */
export type ReviewRow = {
  id: string;
  user_id: string;
  media_id: string;
  diary_entry_id: string | null;
  body: string;
  rating: number | null;
  contains_spoilers: boolean;
  spoiler_through_media_id: string | null;
  like_count: number;
  comment_count: number;
  /** Anything but `visible` only ever reaches the author (`readableBy`). */
  moderation_state: ModerationState;
  /** UTC ISO 8601, microsecond precision. */
  published_at: string;
  edited_at: string | null;
  /** The linked diary entry's date, when the viewer may see the author's diary. */
  watched_on: string | null;
  /** The viewer may see the author's ratings. */
  ratings_visible: boolean;
  liked_by_me: boolean;
  username: string;
  display_name: string | null;
  avatar_key: string | null;
};

const ISO = (column: SQL) =>
  sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Selects and joins shared by every read; `r` = reviews, `u` = author, `s` = settings. */
function selectReviews(viewerId: string | null): SQL {
  return sql`
    SELECT r.id, r.user_id, r.media_id, r.diary_entry_id, r.body, r.rating, r.contains_spoilers,
      r.spoiler_through_media_id, r.like_count, r.comment_count, r.moderation_state,
      ${ISO(sql`r.published_at`)} AS published_at,
      CASE WHEN r.edited_at IS NULL THEN NULL ELSE ${ISO(sql`r.edited_at`)} END AS edited_at,
      CASE WHEN ${sectionVisibleTo(viewerId, 'diary')} THEN de.consumed_on::text END AS watched_on,
      ${sectionVisibleTo(viewerId, 'ratings')} AS ratings_visible,
      ${
        viewerId
          ? sql`EXISTS (SELECT 1 FROM review_likes rl WHERE rl.review_id = r.id AND rl.user_id = ${viewerId})`
          : sql`FALSE`
      } AS liked_by_me,
      u.username, p.display_name, p.avatar_key
    FROM reviews r
    JOIN users u ON u.id = r.user_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    ${SETTINGS_JOIN}
    LEFT JOIN diary_entries de ON de.id = r.diary_entry_id
    JOIN media m ON m.id = r.media_id AND m.merged_into_id IS NULL AND NOT m.is_adult`;
}

/** Reviews that exist for the viewer: live, shown, by an author the viewer may see. */
function visibleTo(viewerId: string | null): SQL {
  return sql`r.deleted_at IS NULL AND r.moderation_state = 'visible' AND ${profileVisibleTo(viewerId)}`;
}

/**
 * As `visibleTo`, and the author can always read their own review, whatever
 * moderation says: they get it with a notice. Only for reads that serve the
 * author themselves; likes, comments, reports, lists of works, the feed and
 * notifications stay on `visibleTo`.
 */
function readableBy(viewerId: string | null): SQL {
  return viewerId
    ? sql`r.deleted_at IS NULL AND (r.moderation_state = 'visible' OR r.user_id = ${viewerId}::uuid)
        AND ${profileVisibleTo(viewerId)}`
    : visibleTo(viewerId);
}

export type MediaSort = 'popular' | 'recent' | 'friends';

export type MediaCursor = { likes?: number; at: string; id: string };

export const reviewsRepository = {
  async find(db: DbExecutor, viewerId: string | null, id: string): Promise<ReviewRow | undefined> {
    const result = await db.execute<ReviewRow>(sql`
      ${selectReviews(viewerId)} WHERE r.id = ${id} AND ${readableBy(viewerId)}
    `);
    return result.rows[0];
  },

  /** Several reviews at once, those the viewer may see (for pages that point at reviews). */
  async findMany(db: DbExecutor, viewerId: string | null, ids: string[]): Promise<ReviewRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<ReviewRow>(sql`
      ${selectReviews(viewerId)}
      WHERE r.id = ANY(${sql.param(ids)}::uuid[]) AND ${visibleTo(viewerId)}
    `);
    return result.rows;
  },

  /** The viewer's own review of a work (they always see their own, moderated or not). */
  async findMine(db: DbExecutor, userId: string, mediaId: string): Promise<ReviewRow | undefined> {
    const result = await db.execute<ReviewRow>(sql`
      ${selectReviews(userId)}
      WHERE r.user_id = ${userId} AND r.media_id = ${mediaId} AND r.deleted_at IS NULL
    `);
    return result.rows[0];
  },

  /** A review the viewer may see, for checks that need no more than its author. */
  async visibleStub(
    db: DbExecutor,
    viewerId: string | null,
    id: string,
  ): Promise<{ id: string; user_id: string; media_id: string } | undefined> {
    const result = await db.execute<{ id: string; user_id: string; media_id: string }>(sql`
      SELECT r.id, r.user_id, r.media_id
      FROM reviews r
      JOIN users u ON u.id = r.user_id
      ${SETTINGS_JOIN}
      JOIN media m ON m.id = r.media_id AND m.merged_into_id IS NULL AND NOT m.is_adult
      WHERE r.id = ${id} AND ${visibleTo(viewerId)}
    `);
    return result.rows[0];
  },

  async pageForMedia(
    db: DbExecutor,
    viewerId: string | null,
    mediaId: string,
    options: { sort: MediaSort; after: MediaCursor | null; limit: number },
  ): Promise<ReviewRow[]> {
    const { sort, after, limit } = options;
    const keyset = after
      ? sort === 'popular'
        ? sql`AND (r.like_count, r.published_at, r.id) <
              (${after.likes ?? 0}::int, ${after.at}::timestamptz, ${after.id}::uuid)`
        : sql`AND (r.published_at, r.id) < (${after.at}::timestamptz, ${after.id}::uuid)`
      : sql``;
    const friends =
      sort === 'friends' && viewerId
        ? sql`AND (r.user_id = ${viewerId} OR EXISTS (
            SELECT 1 FROM follows f
            WHERE f.follower_id = ${viewerId} AND f.followee_id = r.user_id AND f.status = 'accepted'))`
        : sql``;
    const order =
      sort === 'popular'
        ? sql`r.like_count DESC NULLS LAST, r.published_at DESC NULLS LAST, r.id DESC NULLS LAST`
        : sql`r.published_at DESC NULLS LAST, r.id DESC NULLS LAST`;
    const result = await db.execute<ReviewRow>(sql`
      ${selectReviews(viewerId)}
      WHERE r.media_id = ${mediaId} AND ${visibleTo(viewerId)} ${friends} ${keyset}
      ORDER BY ${order}
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  async pageForUser(
    db: DbExecutor,
    viewerId: string | null,
    ownerId: string,
    options: { kind?: MediaKind; after: MediaCursor | null; limit: number },
  ): Promise<ReviewRow[]> {
    const { kind, after, limit } = options;
    const result = await db.execute<ReviewRow>(sql`
      ${selectReviews(viewerId)}
      WHERE r.user_id = ${ownerId}
        AND ${viewerId === ownerId ? readableBy(viewerId) : visibleTo(viewerId)}
        ${kind ? sql`AND m.kind = ${kind}` : sql``}
        ${after ? sql`AND (r.published_at, r.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY r.published_at DESC NULLS LAST, r.id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  // ── Writes ─────────────────────────────────────────────────────────────────

  async insert(
    db: DbExecutor,
    review: {
      userId: string;
      mediaId: string;
      diaryEntryId: string | null;
      body: string;
      rating: number | null;
      containsSpoilers: boolean;
      spoilerThroughMediaId: string | null;
    },
  ): Promise<string> {
    const result = await db.execute<{ id: string }>(sql`
      INSERT INTO reviews (user_id, media_id, diary_entry_id, body, rating, contains_spoilers,
        spoiler_through_media_id)
      VALUES (${review.userId}, ${review.mediaId}, ${review.diaryEntryId}, ${review.body},
        ${review.rating}::smallint, ${review.containsSpoilers}, ${review.spoilerThroughMediaId})
      RETURNING id
    `);
    return result.rows[0]!.id;
  },

  /**
   * The author's live review, locked for an edit or delete. Whatever its
   * moderation state: the service refuses edits to a moderated review (only
   * deleting it is allowed), and a deleted one no longer counts towards the work.
   */
  async lockOwn(
    db: DbExecutor,
    userId: string,
    id: string,
  ): Promise<
    | {
        id: string;
        media_id: string;
        body: string;
        contains_spoilers: boolean;
        spoiler_through_media_id: string | null;
        diary_entry_id: string | null;
        moderation_state: ModerationState;
      }
    | undefined
  > {
    const result = await db.execute<{
      id: string;
      media_id: string;
      body: string;
      contains_spoilers: boolean;
      spoiler_through_media_id: string | null;
      diary_entry_id: string | null;
      moderation_state: ModerationState;
    }>(sql`
      SELECT id, media_id, body, contains_spoilers, spoiler_through_media_id, diary_entry_id,
             moderation_state
      FROM reviews
      WHERE id = ${id} AND user_id = ${userId} AND deleted_at IS NULL
      FOR UPDATE
    `);
    return result.rows[0];
  },

  async update(
    db: DbExecutor,
    id: string,
    changes: {
      body: string;
      rating: number | null;
      containsSpoilers: boolean;
      spoilerThroughMediaId: string | null;
      diaryEntryId: string | null;
      edited: boolean;
    },
  ): Promise<void> {
    await db.execute(sql`
      UPDATE reviews SET body = ${changes.body}, rating = ${changes.rating}::smallint,
        contains_spoilers = ${changes.containsSpoilers},
        spoiler_through_media_id = ${changes.spoilerThroughMediaId},
        diary_entry_id = ${changes.diaryEntryId},
        edited_at = CASE WHEN ${changes.edited} THEN now() ELSE edited_at END
      WHERE id = ${id}
    `);
  },

  /** Deletes the review: the row stays as a tombstone, the text goes now. */
  async softDelete(db: DbExecutor, id: string): Promise<void> {
    await db.execute(sql`
      UPDATE reviews SET deleted_at = now(), body = '', rating = NULL, diary_entry_id = NULL
      WHERE id = ${id}
    `);
  },

  /**
   * Moves a work's review count. A single row, taken last in the transaction,
   * so it cannot take part in a lock cycle with the tracking ledger (which
   * locks several rows in id order).
   */
  async adjustReviewCount(db: DbExecutor, mediaId: string, delta: 1 | -1): Promise<void> {
    await db.execute(
      sql`INSERT INTO media_stats (media_id) VALUES (${mediaId}) ON CONFLICT (media_id) DO NOTHING`,
    );
    await db.execute(sql`
      UPDATE media_stats SET review_count = greatest(review_count + ${delta}, 0), updated_at = now()
      WHERE media_id = ${mediaId}
    `);
  },

  // ── Likes ──────────────────────────────────────────────────────────────────

  /** Adds the like; the count only moves if it was new. Returns the count and whether it was new. */
  async addLike(
    db: DbExecutor,
    reviewId: string,
    userId: string,
  ): Promise<{ likeCount: number; added: boolean }> {
    const inserted = await db.execute(sql`
      INSERT INTO review_likes (review_id, user_id) VALUES (${reviewId}, ${userId})
      ON CONFLICT DO NOTHING
    `);
    const added = (inserted.rowCount ?? 0) > 0;
    const result = await db.execute<{ like_count: number }>(sql`
      UPDATE reviews SET like_count = greatest(like_count + ${added ? 1 : 0}, 0)
      WHERE id = ${reviewId} RETURNING like_count
    `);
    return { likeCount: result.rows[0]!.like_count, added };
  },

  async removeLike(
    db: DbExecutor,
    reviewId: string,
    userId: string,
  ): Promise<{ likeCount: number; removed: boolean } | undefined> {
    const deleted = await db.execute(sql`
      DELETE FROM review_likes WHERE review_id = ${reviewId} AND user_id = ${userId}
    `);
    const removed = (deleted.rowCount ?? 0) > 0;
    const result = await db.execute<{ like_count: number }>(sql`
      UPDATE reviews SET like_count = greatest(like_count - ${removed ? 1 : 0}, 0)
      WHERE id = ${reviewId} AND deleted_at IS NULL RETURNING like_count
    `);
    const row = result.rows[0];
    return row ? { likeCount: row.like_count, removed } : undefined;
  },

  // ── Scope & links ──────────────────────────────────────────────────────────

  /** Is `candidateId` a season or episode somewhere below `ancestorId`? */
  async isDescendant(db: DbExecutor, ancestorId: string, candidateId: string): Promise<boolean> {
    const result = await db.execute<{ found: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM media c
        LEFT JOIN media p ON p.id = c.parent_id
        WHERE c.id = ${candidateId} AND c.kind IN ('season', 'episode')
          AND (c.parent_id = ${ancestorId} OR p.parent_id = ${ancestorId})
      ) AS found
    `);
    return result.rows[0]!.found;
  },

  /** The user's diary entries for a work, newest first: is `entryId` one of them? */
  async ownsDiaryEntry(
    db: DbExecutor,
    userId: string,
    mediaId: string,
    entryId: string,
  ): Promise<boolean> {
    const result = await db.execute<{ found: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM diary_entries WHERE id = ${entryId} AND user_id = ${userId} AND media_id = ${mediaId}
      ) AS found
    `);
    return result.rows[0]!.found;
  },

  async latestDiaryEntry(db: DbExecutor, userId: string, mediaId: string): Promise<string | null> {
    const result = await db.execute<{ id: string }>(sql`
      SELECT id FROM diary_entries WHERE user_id = ${userId} AND media_id = ${mediaId}
      ORDER BY consumed_on DESC, id DESC LIMIT 1
    `);
    return result.rows[0]?.id ?? null;
  },

  /** The user's current rating of a work (what a review snapshots). */
  async currentRating(db: DbExecutor, userId: string, mediaId: string): Promise<number | null> {
    const result = await db.execute<{ rating: number | null }>(sql`
      SELECT rating FROM user_media WHERE user_id = ${userId} AND media_id = ${mediaId}
    `);
    return result.rows[0]?.rating ?? null;
  },

  /**
   * Which of these spoiler targets has the viewer got through? A target is a
   * film, album or track the viewer finished; an episode they or anything later
   * in the series has watched; a season they finished or any later season has
   * an episode watched in; or a series they finished. Finishing a container
   * covers what is inside it. Specials (season 0) only cover themselves.
   */
  async coveredTargets(
    db: DbExecutor,
    viewerId: string,
    targetIds: string[],
  ): Promise<Set<string>> {
    if (targetIds.length === 0) return new Set();
    const result = await db.execute<{ id: string }>(sql`
      WITH t AS (
        SELECT m.id, m.kind, m.position, m.parent_id, p.parent_id AS grandparent_id,
          p.position AS parent_position
        FROM media m LEFT JOIN media p ON p.id = m.parent_id
        WHERE m.id = ANY(${sql.param(targetIds)}::uuid[])
      )
      SELECT t.id FROM t WHERE
        EXISTS (
          SELECT 1 FROM user_media um
          WHERE um.user_id = ${viewerId} AND um.status = 'completed'
            AND um.media_id = ANY (CASE
              -- Specials are watched one by one: finishing the series does not cover them.
              WHEN t.kind = 'season' AND t.position = 0 THEN ARRAY[t.id]
              WHEN t.kind = 'episode' AND t.parent_position = 0 THEN ARRAY[t.id, t.parent_id]
              ELSE ARRAY[t.id, t.parent_id, t.grandparent_id]
            END))
        OR (t.kind = 'episode' AND t.parent_position > 0 AND EXISTS (
          SELECT 1 FROM media e
          JOIN media s ON s.id = e.parent_id
          JOIN user_media um ON um.media_id = e.id AND um.user_id = ${viewerId} AND um.status = 'completed'
          WHERE s.parent_id = t.grandparent_id AND e.kind = 'episode'
            AND (s.position > t.parent_position
                 OR (s.position = t.parent_position AND e.position > t.position))))
        OR (t.kind = 'season' AND t.position > 0 AND EXISTS (
          SELECT 1 FROM media e
          JOIN media s ON s.id = e.parent_id
          JOIN user_media um ON um.media_id = e.id AND um.user_id = ${viewerId} AND um.status = 'completed'
          WHERE s.parent_id = t.parent_id AND e.kind = 'episode' AND s.position > t.position))
    `);
    return new Set(result.rows.map((row) => row.id));
  },

  // ── Maintenance ────────────────────────────────────────────────────────────

  /** Recomputes like / comment / review counters from the rows; returns how many were repaired. */
  async reconcile(db: DbExecutor): Promise<number> {
    const reviewLikes = await db.execute(sql`
      UPDATE reviews r SET like_count = x.n
      FROM (SELECT r2.id, count(rl.review_id)::int AS n FROM reviews r2
            LEFT JOIN review_likes rl ON rl.review_id = r2.id GROUP BY r2.id) x
      WHERE r.id = x.id AND r.like_count <> x.n
    `);
    const reviewComments = await db.execute(sql`
      UPDATE reviews r SET comment_count = x.n
      FROM (SELECT r2.id, count(c.id)::int AS n FROM reviews r2
            LEFT JOIN comments c ON c.review_id = r2.id AND c.deleted_at IS NULL
              AND c.moderation_state = 'visible'
            GROUP BY r2.id) x
      WHERE r.id = x.id AND r.comment_count <> x.n
    `);
    const commentLikes = await db.execute(sql`
      UPDATE comments c SET like_count = x.n
      FROM (SELECT c2.id, count(cl.comment_id)::int AS n FROM comments c2
            LEFT JOIN comment_likes cl ON cl.comment_id = c2.id GROUP BY c2.id) x
      WHERE c.id = x.id AND c.like_count <> x.n
    `);
    const counts = await db.execute(sql`
      WITH ids AS (
        SELECT media_id FROM reviews WHERE deleted_at IS NULL
        UNION SELECT media_id FROM media_stats WHERE review_count > 0
      ), fresh AS (
        SELECT i.media_id, count(r.id)::int AS n FROM ids i
        LEFT JOIN reviews r ON r.media_id = i.media_id AND r.deleted_at IS NULL
          AND r.moderation_state = 'visible'
        GROUP BY i.media_id
      )
      INSERT INTO media_stats AS s (media_id, review_count)
      SELECT media_id, n FROM fresh ORDER BY media_id
      ON CONFLICT (media_id) DO UPDATE SET review_count = EXCLUDED.review_count, updated_at = now()
      WHERE s.review_count <> EXCLUDED.review_count
    `);
    return (
      (reviewLikes.rowCount ?? 0) +
      (reviewComments.rowCount ?? 0) +
      (commentLikes.rowCount ?? 0) +
      (counts.rowCount ?? 0)
    );
  },

  /**
   * Removes tombstones older than `days`: reviews (their comments and likes
   * go with them) and deleted comments that have no replies left.
   */
  async purgeTombstones(db: DbExecutor, days: number): Promise<number> {
    const reviews = await db.execute(sql`
      DELETE FROM reviews WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => ${days})
    `);
    // A tombstone stays while a reply that is not itself due still hangs under it.
    const comments = await db.execute(sql`
      DELETE FROM comments c
      WHERE c.deleted_at IS NOT NULL AND c.deleted_at < now() - make_interval(days => ${days})
        AND NOT EXISTS (
          SELECT 1 FROM comments r
          WHERE r.parent_id = c.id
            AND NOT (r.deleted_at IS NOT NULL AND r.deleted_at < now() - make_interval(days => ${days})))
    `);
    return (reviews.rowCount ?? 0) + (comments.rowCount ?? 0);
  },

  /**
   * Before accounts are erased: takes their likes and comments out of other
   * people's counters, and their reviews out of each work's review count.
   */
  async releaseUsers(db: DbExecutor, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    const ids = sql.param(userIds);
    await db.execute(sql`
      UPDATE reviews r SET like_count = greatest(r.like_count - x.n, 0)
      FROM (SELECT review_id, count(*)::int AS n FROM review_likes
            WHERE user_id = ANY(${ids}::uuid[]) GROUP BY review_id) x
      WHERE r.id = x.review_id
    `);
    await db.execute(sql`
      UPDATE comments c SET like_count = greatest(c.like_count - x.n, 0)
      FROM (SELECT comment_id, count(*)::int AS n FROM comment_likes
            WHERE user_id = ANY(${ids}::uuid[]) GROUP BY comment_id) x
      WHERE c.id = x.comment_id
    `);
    await db.execute(sql`
      UPDATE reviews r SET comment_count = greatest(r.comment_count - x.n, 0)
      FROM (SELECT review_id, count(*)::int AS n FROM comments
            WHERE author_id = ANY(${ids}::uuid[]) AND deleted_at IS NULL
              AND moderation_state = 'visible' AND review_id IS NOT NULL
            GROUP BY review_id) x
      WHERE r.id = x.review_id
    `);
    await db.execute(sql`
      UPDATE media_stats s SET review_count = greatest(s.review_count - x.n, 0), updated_at = now()
      FROM (SELECT media_id, count(*)::int AS n FROM reviews
            WHERE user_id = ANY(${ids}::uuid[]) AND deleted_at IS NULL AND moderation_state = 'visible'
            GROUP BY media_id ORDER BY media_id) x
      WHERE s.media_id = x.media_id
    `);
  },
};
