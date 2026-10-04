import {
  MOODS,
  MOOD_DERIVED_CAP,
  MOOD_DERIVED_SCALE,
  MOOD_MIN_SCORE,
  type ExploreKind,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { narrow } from '../discovery/repository';
import { SUMMARY_COLUMNS, SUMMARY_JOINS, VISIBLE, type SummaryRow } from '../media/repository';
import { notYetMine } from '../recommendations/unseen';

/** A work in a mood with the numbers it is ranked and shown by. */
export type MoodWorkRow = SummaryRow & {
  score: number;
  votes: number;
  rating_count: number | null;
  rating_sum: number | null;
};

export type WorkMoodRow = { id: number; slug: string; score: number; votes: number };

/**
 * A mood page orders works by how strongly they fit the mood, scaled by how well they are rated
 * (an unrated work counts as 70, the middle): fit comes first, a better rating breaks the
 * near-ties. Computed over the mood's members; the order moves with the hourly scores.
 */
const RANK = sql`(mm.score * (0.5 + 0.5 * least(1.0, greatest(0.0,
  (coalesce(st.acclaim_score, 70) - 40) / 60.0))))`;

export const moodsRepository = {
  /** The curated moods in the database, by slug (ids are the database's own). */
  async vocabulary(db: DbExecutor): Promise<Map<string, number>> {
    const result = await db.execute<{ id: number; slug: string }>(
      sql`SELECT id, slug FROM genres WHERE type = 'mood'`,
    );
    return new Map(result.rows.map((row) => [row.slug, row.id]));
  },

  /** How many works are in each mood (strong enough), of a kind of work or all. */
  async counts(db: DbExecutor, kind: ExploreKind | undefined): Promise<Map<number, number>> {
    const result = await db.execute<{ mood_id: number; works: number }>(sql`
      SELECT mm.mood_id, count(*)::int AS works
      FROM media_moods mm JOIN media m ON m.id = mm.media_id
      WHERE mm.score >= ${MOOD_MIN_SCORE} AND m.parent_id IS NULL AND ${VISIBLE} AND ${narrow(kind)}
      GROUP BY mm.mood_id
    `);
    return new Map(result.rows.map((row) => [row.mood_id, row.works]));
  },

  /**
   * The works of a mood, best fit first. With a viewer and `hideSeen`, what they have watched,
   * rated, queued or hidden is left out. One more than `limit` is read so the caller knows
   * whether there is more.
   */
  async page(
    db: DbExecutor,
    moodId: number,
    options: {
      kind: ExploreKind | undefined;
      viewerId: string | null;
      hideSeen: boolean;
      limit: number;
      offset: number;
    },
  ): Promise<MoodWorkRow[]> {
    const unseen =
      options.viewerId && options.hideSeen ? sql`AND ${notYetMine(options.viewerId)}` : sql``;
    const result = await db.execute<MoodWorkRow>(sql`
      SELECT ${SUMMARY_COLUMNS}, mm.score::float8 AS score, mm.votes,
        st.rating_count, st.rating_sum::float8 AS rating_sum
      FROM media_moods mm
      JOIN media m ON m.id = mm.media_id ${SUMMARY_JOINS}
      LEFT JOIN media_stats st ON st.media_id = m.id
      WHERE mm.mood_id = ${moodId} AND mm.score >= ${MOOD_MIN_SCORE}
        AND m.parent_id IS NULL AND ${VISIBLE} AND ${narrow(options.kind)} ${unseen}
      ORDER BY ${RANK} DESC NULLS LAST, mm.media_id DESC NULLS LAST
      LIMIT ${options.limit + 1} OFFSET ${options.offset}
    `);
    return result.rows;
  },

  // ── One work ────────────────────────────────────────────────────────────────

  /**
   * The moods a work has (strong enough), strongest first, and those the viewer tagged it with
   * even if not enough people agree yet: they must see their own tag.
   */
  async forWork(
    db: DbExecutor,
    mediaId: string,
    alsoMood: readonly number[] = [],
  ): Promise<WorkMoodRow[]> {
    const result = await db.execute<WorkMoodRow>(sql`
      SELECT g.id, g.slug, mm.score::float8 AS score, mm.votes
      FROM media_moods mm JOIN genres g ON g.id = mm.mood_id
      WHERE mm.media_id = ${mediaId}
        AND (mm.score >= ${MOOD_MIN_SCORE} OR mm.mood_id = ANY(${sql.param([...alsoMood])}::int[]))
      ORDER BY mm.score DESC, g.id
    `);
    return result.rows;
  },

  /** The moods the viewer tagged this work with. */
  async votesOf(db: DbExecutor, userId: string, mediaId: string): Promise<number[]> {
    const result = await db.execute<{ mood_id: number }>(sql`
      SELECT mood_id FROM media_tag_votes WHERE user_id = ${userId} AND media_id = ${mediaId}
    `);
    return result.rows.map((row) => row.mood_id);
  },

  /** May the viewer tag this work: they rated it, liked it or finished it. */
  async hasSeen(db: DbExecutor, userId: string, mediaId: string): Promise<boolean> {
    const result = await db.execute<{ seen: boolean }>(sql`
      SELECT EXISTS (SELECT 1 FROM user_media um
        WHERE um.user_id = ${userId} AND um.media_id = ${mediaId}
          AND (um.rating IS NOT NULL OR um.liked OR um.status = 'completed')) AS seen
    `);
    return result.rows[0]?.seen ?? false;
  },

  /** One writer at a time per work and mood, so every vote is counted. */
  async lockPair(db: DbExecutor, mediaId: string, moodId: number): Promise<void> {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`mood:${mediaId}:${moodId}`}, 0))`,
    );
  },

  async countVotesBy(db: DbExecutor, userId: string, mediaId: string): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM media_tag_votes WHERE user_id = ${userId} AND media_id = ${mediaId}
    `);
    return result.rows[0]?.n ?? 0;
  },

  /** Records the vote; false when the person had already tagged it so. */
  async addVote(db: DbExecutor, userId: string, mediaId: string, moodId: number): Promise<boolean> {
    const result = await db.execute(sql`
      INSERT INTO media_tag_votes (media_id, mood_id, user_id) VALUES (${mediaId}, ${moodId}, ${userId})
      ON CONFLICT DO NOTHING
    `);
    return (result.rowCount ?? 0) > 0;
  },

  async removeVote(
    db: DbExecutor,
    userId: string,
    mediaId: string,
    moodId: number,
  ): Promise<boolean> {
    const result = await db.execute(sql`
      DELETE FROM media_tag_votes
      WHERE user_id = ${userId} AND media_id = ${mediaId} AND mood_id = ${moodId}
    `);
    return (result.rowCount ?? 0) > 0;
  },

  /**
   * Counts the votes for one work and mood afresh (banned people's do not count, as for every
   * other number about a work) and writes the row: made when the first vote comes, gone when
   * neither votes nor genres speak for it. The caller holds `lockPair`.
   */
  async recountPair(db: DbExecutor, mediaId: string, moodId: number): Promise<void> {
    const counted = await db.execute<{ votes: number }>(sql`
      SELECT count(*)::int AS votes FROM media_tag_votes v
      JOIN users u ON u.id = v.user_id AND u.status <> 'banned'
      WHERE v.media_id = ${mediaId} AND v.mood_id = ${moodId}
    `);
    const votes = counted.rows[0]?.votes ?? 0;
    if (votes > 0) {
      await db.execute(sql`
        INSERT INTO media_moods (media_id, mood_id, votes) VALUES (${mediaId}, ${moodId}, ${votes})
        ON CONFLICT (media_id, mood_id) DO UPDATE SET votes = EXCLUDED.votes, updated_at = now()
      `);
      return;
    }
    // No vote left: the row goes unless the genres still speak for it.
    await db.execute(sql`
      DELETE FROM media_moods WHERE media_id = ${mediaId} AND mood_id = ${moodId} AND derived = 0
    `);
    await db.execute(sql`
      UPDATE media_moods SET votes = 0, updated_at = now()
      WHERE media_id = ${mediaId} AND mood_id = ${moodId} AND votes > 0
    `);
  },

  // ── Keeping the rows right (the hourly job) ─────────────────────────────────

  /**
   * Sets every work's `derived` strength from its genres and the curated hints: for each mood the
   * hints of the work's genres combine as `1 − Π(1 − scale × hint × genre weight)` (two weak hints
   * add up, one strong one is enough), capped so that votes can beat it. Only top-level works of
   * a kind the mood is for. Writes only what changed. Returns the rows written or removed.
   */
  async derive(db: DbExecutor): Promise<number> {
    const hints = MOODS.flatMap((mood) =>
      Object.entries(mood.genres).map(([genre, hint]) => ({ mood: mood.slug, genre, hint })),
    );
    await db.execute(sql`
      CREATE TEMP TABLE moods_derived ON COMMIT DROP AS
      SELECT mg.media_id, mood.id AS mood_id,
        least(${MOOD_DERIVED_CAP}::float8, 1 - exp(sum(ln(1 - least(0.99,
          ${MOOD_DERIVED_SCALE}::float8 * h.hint * mg.weight)))))::real AS derived
      FROM unnest(${sql.param(hints.map((x) => x.mood))}::text[],
        ${sql.param(hints.map((x) => x.genre))}::text[],
        ${sql.param(hints.map((x) => x.hint))}::float8[]) AS h(mood, genre, hint)
      JOIN genres mood ON mood.slug = h.mood AND mood.type = 'mood'
      JOIN genres g ON g.slug = h.genre
      JOIN media_genres mg ON mg.genre_id = g.id
      JOIN media m ON m.id = mg.media_id AND m.parent_id IS NULL AND m.merged_into_id IS NULL
        AND m.kind = ANY(mood.applies_to)
      GROUP BY mg.media_id, mood.id
    `);
    const written = await db.execute(sql`
      INSERT INTO media_moods (media_id, mood_id, derived)
      SELECT media_id, mood_id, derived FROM moods_derived WHERE derived > 0
      ON CONFLICT (media_id, mood_id) DO UPDATE SET derived = EXCLUDED.derived, updated_at = now()
      WHERE media_moods.derived IS DISTINCT FROM EXCLUDED.derived
    `);
    const cleared = await db.execute(sql`
      UPDATE media_moods mm SET derived = 0, updated_at = now()
      WHERE mm.derived > 0 AND mm.votes > 0
        AND NOT EXISTS (SELECT 1 FROM moods_derived d
          WHERE d.media_id = mm.media_id AND d.mood_id = mm.mood_id)
    `);
    const removed = await db.execute(sql`
      DELETE FROM media_moods mm
      WHERE mm.derived > 0 AND mm.votes = 0
        AND NOT EXISTS (SELECT 1 FROM moods_derived d
          WHERE d.media_id = mm.media_id AND d.mood_id = mm.mood_id)
    `);
    return (written.rowCount ?? 0) + (cleared.rowCount ?? 0) + (removed.rowCount ?? 0);
  },

  /** Counts every vote afresh and corrects the rows that disagree. Returns the rows corrected. */
  async reconcileVotes(db: DbExecutor): Promise<number> {
    await db.execute(sql`
      CREATE TEMP TABLE moods_counted ON COMMIT DROP AS
      SELECT v.media_id, v.mood_id, count(*)::int AS votes
      FROM media_tag_votes v JOIN users u ON u.id = v.user_id AND u.status <> 'banned'
      GROUP BY v.media_id, v.mood_id
    `);
    const written = await db.execute(sql`
      INSERT INTO media_moods (media_id, mood_id, votes)
      SELECT media_id, mood_id, votes FROM moods_counted
      ON CONFLICT (media_id, mood_id) DO UPDATE SET votes = EXCLUDED.votes, updated_at = now()
      WHERE media_moods.votes IS DISTINCT FROM EXCLUDED.votes
    `);
    // Rows with votes nobody holds any more: gone if the genres do not speak for them either.
    const removed = await db.execute(sql`
      DELETE FROM media_moods mm
      WHERE mm.derived = 0 AND mm.votes > 0
        AND NOT EXISTS (SELECT 1 FROM moods_counted c
          WHERE c.media_id = mm.media_id AND c.mood_id = mm.mood_id)
    `);
    const zeroed = await db.execute(sql`
      UPDATE media_moods mm SET votes = 0, updated_at = now()
      WHERE mm.votes > 0
        AND NOT EXISTS (SELECT 1 FROM moods_counted c
          WHERE c.media_id = mm.media_id AND c.mood_id = mm.mood_id)
    `);
    return (written.rowCount ?? 0) + (zeroed.rowCount ?? 0) + (removed.rowCount ?? 0);
  },

  /**
   * An account is being erased: its tags go and the counts of the works it tagged follow
   * (before the user row is deleted, as for the other modules).
   */
  async releaseUsers(db: DbExecutor, userIds: readonly string[]): Promise<void> {
    if (userIds.length === 0) return;
    const ids = sql`${sql.param([...userIds])}::uuid[]`;
    await db.execute(sql`
      CREATE TEMP TABLE moods_released ON COMMIT DROP AS
      SELECT DISTINCT media_id, mood_id FROM media_tag_votes WHERE user_id = ANY(${ids})
    `);
    await db.execute(sql`DELETE FROM media_tag_votes WHERE user_id = ANY(${ids})`);
    // Counted afresh without them; a row nothing speaks for any more goes.
    await db.execute(sql`
      DELETE FROM media_moods mm USING moods_released r
      WHERE mm.media_id = r.media_id AND mm.mood_id = r.mood_id AND mm.derived = 0
        AND NOT EXISTS (SELECT 1 FROM media_tag_votes v JOIN users u ON u.id = v.user_id AND u.status <> 'banned'
          WHERE v.media_id = mm.media_id AND v.mood_id = mm.mood_id)
    `);
    await db.execute(sql`
      UPDATE media_moods mm SET updated_at = now(), votes = (
        SELECT count(*)::int FROM media_tag_votes v JOIN users u ON u.id = v.user_id AND u.status <> 'banned'
        WHERE v.media_id = mm.media_id AND v.mood_id = mm.mood_id)
      FROM moods_released r WHERE mm.media_id = r.media_id AND mm.mood_id = r.mood_id
    `);
    await db.execute(sql`DROP TABLE moods_released`);
  },
};
