import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';

/** Users other people can see: not deactivated, not banned (`alias` = the users table). */
export const visibleUser = (alias = 'u'): SQL =>
  sql`${sql.raw(alias)}.status IN ('active', 'suspended')`;
export const VISIBLE_USER = visibleUser();

export type UserSummaryRow = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_key: string | null;
};

/** `u` = users, `p` = user_profiles (left joined). */
export const USER_SUMMARY_COLUMNS = sql`u.id, u.username, p.display_name, p.avatar_key`;

/**
 * Hides users who blocked the viewer or whom the viewer blocked (`alias`, `u`
 * unless said otherwise, is the listed user). Blocking hides people from each
 * other everywhere.
 */
export function notBlockedWith(viewerId: string | null, alias = 'u'): SQL {
  if (!viewerId) return sql`TRUE`;
  const user = sql.raw(`${alias}.id`);
  return sql`NOT EXISTS (
    SELECT 1 FROM blocks b
    WHERE (b.blocker_id = ${viewerId} AND b.blocked_id = ${user})
       OR (b.blocker_id = ${user} AND b.blocked_id = ${viewerId}))`;
}

async function bumpStats(
  db: DbExecutor,
  userId: string,
  column: 'followers_count' | 'following_count',
  delta: number,
): Promise<void> {
  // Upsert so counters exist from the first follow; the row is the lock that
  // serialises concurrent changes to the same counter.
  await db.execute(sql`
    INSERT INTO user_stats (user_id, ${sql.raw(column)}) VALUES (${userId}, greatest(${delta}, 0))
    ON CONFLICT (user_id) DO UPDATE
      SET ${sql.raw(column)} = greatest(user_stats.${sql.raw(column)} + ${delta}, 0)
  `);
}

export const socialRepository = {
  /** Summaries of users others can see (deactivated and banned ones are absent). */
  async summariesByIds(db: DbExecutor, ids: string[]): Promise<UserSummaryRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<UserSummaryRow>(sql`
      SELECT ${USER_SUMMARY_COLUMNS}
      FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
      WHERE u.id = ANY(${sql.param(ids)}::uuid[]) AND ${VISIBLE_USER}
    `);
    return result.rows;
  },

  async findVisibleUserByUsername(
    db: DbExecutor,
    username: string,
  ): Promise<{ id: string; username: string; created_at: string } | undefined> {
    const result = await db.execute<{ id: string; username: string; created_at: string }>(sql`
      SELECT u.id, u.username, to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at FROM users u
      WHERE u.username = ${username} AND ${VISIBLE_USER}
    `);
    return result.rows[0];
  },

  async isVisibleUser(db: DbExecutor, userId: string): Promise<boolean> {
    const result = await db.execute(
      sql`SELECT 1 FROM users u WHERE u.id = ${userId} AND ${VISIBLE_USER}`,
    );
    return result.rows.length > 0;
  },

  /**
   * Serialises every follow/block change between two users (in either
   * direction), so a follow can never slip in beside a concurrent block.
   */
  async lockPair(db: DbExecutor, a: string, b: string): Promise<void> {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`social:${key}`}, 0))`);
  },

  async isBlockedEitherWay(
    db: DbExecutor,
    a: string,
    b: string,
  ): Promise<{ aBlocksB: boolean; bBlocksA: boolean }> {
    const result = await db.execute<{ a_blocks_b: boolean; b_blocks_a: boolean }>(sql`
      SELECT
        EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ${a} AND blocked_id = ${b}) AS a_blocks_b,
        EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ${b} AND blocked_id = ${a}) AS b_blocks_a
    `);
    return { aBlocksB: result.rows[0]!.a_blocks_b, bBlocksA: result.rows[0]!.b_blocks_a };
  },

  /**
   * Read under a share lock: a concurrent switch of the setting (which accepts
   * pending requests) waits for this follow, so no request is left pending.
   */
  async requiresApproval(db: DbExecutor, userId: string): Promise<boolean> {
    const result = await db.execute<{ require_follow_approval: boolean }>(sql`
      SELECT require_follow_approval FROM user_settings WHERE user_id = ${userId} FOR SHARE
    `);
    return result.rows[0]?.require_follow_approval ?? false;
  },

  /** Inserts a follow if none exists. Returns the inserted status, or null if one existed. */
  async insertFollow(
    db: DbExecutor,
    followerId: string,
    followeeId: string,
    status: 'accepted' | 'pending',
  ): Promise<'accepted' | 'pending' | null> {
    const result = await db.execute<{ status: 'accepted' | 'pending' }>(sql`
      INSERT INTO follows (follower_id, followee_id, status) VALUES (${followerId}, ${followeeId}, ${status})
      ON CONFLICT DO NOTHING
      RETURNING status
    `);
    return result.rows[0]?.status ?? null;
  },

  async followStatus(
    db: DbExecutor,
    followerId: string,
    followeeId: string,
  ): Promise<'accepted' | 'pending' | null> {
    const result = await db.execute<{ status: 'accepted' | 'pending' }>(sql`
      SELECT status FROM follows WHERE follower_id = ${followerId} AND followee_id = ${followeeId}
    `);
    return result.rows[0]?.status ?? null;
  },

  /** Deletes a follow; returns its status if one was deleted. */
  async deleteFollow(
    db: DbExecutor,
    followerId: string,
    followeeId: string,
    onlyStatus?: 'pending',
  ): Promise<'accepted' | 'pending' | null> {
    const result = await db.execute<{ status: 'accepted' | 'pending' }>(sql`
      DELETE FROM follows WHERE follower_id = ${followerId} AND followee_id = ${followeeId}
        ${onlyStatus ? sql`AND status = ${onlyStatus}` : sql``}
      RETURNING status
    `);
    return result.rows[0]?.status ?? null;
  },

  async acceptFollow(db: DbExecutor, followerId: string, followeeId: string): Promise<boolean> {
    const result = await db.execute(sql`
      UPDATE follows SET status = 'accepted'
      WHERE follower_id = ${followerId} AND followee_id = ${followeeId} AND status = 'pending'
      RETURNING 1
    `);
    return result.rows.length > 0;
  },

  /** Accepts every pending request to a user (they stopped requiring approval). */
  async acceptAllPending(db: DbExecutor, followeeId: string): Promise<string[]> {
    const result = await db.execute<{ follower_id: string }>(sql`
      UPDATE follows SET status = 'accepted'
      WHERE followee_id = ${followeeId} AND status = 'pending'
      RETURNING follower_id
    `);
    return result.rows.map((row) => row.follower_id);
  },

  /** Counter change for one accepted follow edge appearing (+1) or disappearing (-1). */
  async adjustFollowCounts(db: DbExecutor, followerId: string, followeeId: string, delta: 1 | -1) {
    await bumpStats(db, followeeId, 'followers_count', delta);
    await bumpStats(db, followerId, 'following_count', delta);
  },

  async adjustFollowersCount(db: DbExecutor, userId: string, delta: number) {
    await bumpStats(db, userId, 'followers_count', delta);
  },

  async insertBlock(db: DbExecutor, blockerId: string, blockedId: string): Promise<boolean> {
    const result = await db.execute(sql`
      INSERT INTO blocks (blocker_id, blocked_id) VALUES (${blockerId}, ${blockedId})
      ON CONFLICT DO NOTHING RETURNING 1
    `);
    return result.rows.length > 0;
  },

  async deleteBlock(db: DbExecutor, blockerId: string, blockedId: string): Promise<void> {
    await db.execute(
      sql`DELETE FROM blocks WHERE blocker_id = ${blockerId} AND blocked_id = ${blockedId}`,
    );
  },

  async insertMute(db: DbExecutor, muterId: string, mutedId: string): Promise<void> {
    await db.execute(sql`
      INSERT INTO mutes (muter_id, muted_id) VALUES (${muterId}, ${mutedId}) ON CONFLICT DO NOTHING
    `);
  },

  async deleteMute(db: DbExecutor, muterId: string, mutedId: string): Promise<void> {
    await db.execute(sql`DELETE FROM mutes WHERE muter_id = ${muterId} AND muted_id = ${mutedId}`);
  },

  async counts(db: DbExecutor, userId: string): Promise<{ followers: number; following: number }> {
    const result = await db.execute<{ followers_count: number; following_count: number }>(sql`
      SELECT followers_count, following_count FROM user_stats WHERE user_id = ${userId}
    `);
    const row = result.rows[0];
    return { followers: row?.followers_count ?? 0, following: row?.following_count ?? 0 };
  },

  /**
   * One side of the graph (`followers` of or `following` by a user), newest
   * first, keyset-paginated on (followed at, user id).
   */
  async connections(
    db: DbExecutor,
    params: {
      userId: string;
      direction: 'followers' | 'following';
      status: 'accepted' | 'pending';
      viewerId: string | null;
      after: { at: string; id: string } | null;
      limit: number;
    },
  ): Promise<Array<UserSummaryRow & { followed_at_text: string }>> {
    const [own, other] =
      params.direction === 'followers'
        ? [sql`f.followee_id`, sql`f.follower_id`]
        : [sql`f.follower_id`, sql`f.followee_id`];
    const result = await db.execute<UserSummaryRow & { followed_at_text: string }>(sql`
      SELECT ${USER_SUMMARY_COLUMNS},
        to_char(f.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS followed_at_text
      FROM follows f
      JOIN users u ON u.id = ${other}
      LEFT JOIN user_profiles p ON p.user_id = u.id
      WHERE ${own} = ${params.userId} AND f.status = ${params.status}
        AND ${VISIBLE_USER} AND ${notBlockedWith(params.viewerId)}
        ${params.after ? sql`AND (f.created_at, u.id) < (${params.after.at}::timestamptz, ${params.after.id}::uuid)` : sql``}
      ORDER BY f.created_at DESC, u.id DESC
      LIMIT ${params.limit + 1}
    `);
    return result.rows;
  },

  /** People a user blocked or muted, newest first. */
  async blockedOrMuted(
    db: DbExecutor,
    table: 'blocks' | 'mutes',
    userId: string,
    after: { at: string; id: string } | null,
    limit: number,
  ): Promise<Array<UserSummaryRow & { at_text: string }>> {
    const [owner, target] =
      table === 'blocks' ? ['blocker_id', 'blocked_id'] : ['muter_id', 'muted_id'];
    const result = await db.execute<UserSummaryRow & { at_text: string }>(sql`
      SELECT ${USER_SUMMARY_COLUMNS},
        to_char(x.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_text
      FROM ${sql.raw(table)} x
      JOIN users u ON u.id = x.${sql.raw(target)}
      LEFT JOIN user_profiles p ON p.user_id = u.id
      WHERE x.${sql.raw(owner)} = ${userId}
        ${after ? sql`AND (x.created_at, u.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY x.created_at DESC, u.id DESC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /**
   * Recomputes every counter from the follow graph and fixes drifted rows
   * (scheduled reconciliation). Returns how many rows were corrected.
   */
  async reconcileStats(db: DbExecutor): Promise<number> {
    const result = await db.execute(sql`
      INSERT INTO user_stats (user_id, followers_count, following_count)
      SELECT u.id, coalesce(fr.n, 0), coalesce(fg.n, 0)
      FROM users u
      LEFT JOIN (SELECT followee_id, count(*)::int AS n FROM follows WHERE status = 'accepted' GROUP BY followee_id) fr
        ON fr.followee_id = u.id
      LEFT JOIN (SELECT follower_id, count(*)::int AS n FROM follows WHERE status = 'accepted' GROUP BY follower_id) fg
        ON fg.follower_id = u.id
      LEFT JOIN user_stats s ON s.user_id = u.id
      WHERE (s.user_id IS NULL AND (fr.n IS NOT NULL OR fg.n IS NOT NULL))
         OR (s.user_id IS NOT NULL
             AND (s.followers_count <> coalesce(fr.n, 0) OR s.following_count <> coalesce(fg.n, 0)))
      ON CONFLICT (user_id) DO UPDATE
        SET followers_count = EXCLUDED.followers_count, following_count = EXCLUDED.following_count
    `);
    return result.rowCount ?? 0;
  },

  /**
   * Before accounts are erased: takes their accepted follows out of other
   * users' counters (the rows themselves go with the account by cascade).
   */
  async releaseFollowCounts(db: DbExecutor, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    const ids = sql.param(userIds);
    await db.execute(sql`
      UPDATE user_stats s SET followers_count = greatest(s.followers_count - c.n, 0)
      FROM (SELECT followee_id, count(*)::int AS n FROM follows
            WHERE follower_id = ANY(${ids}::uuid[]) AND NOT followee_id = ANY(${ids}::uuid[]) AND status = 'accepted'
            GROUP BY followee_id) c
      WHERE s.user_id = c.followee_id
    `);
    await db.execute(sql`
      UPDATE user_stats s SET following_count = greatest(s.following_count - c.n, 0)
      FROM (SELECT follower_id, count(*)::int AS n FROM follows
            WHERE followee_id = ANY(${ids}::uuid[]) AND NOT follower_id = ANY(${ids}::uuid[]) AND status = 'accepted'
            GROUP BY follower_id) c
      WHERE s.user_id = c.follower_id
    `);
  },
};
