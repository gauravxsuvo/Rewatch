import type { MergeCounts, MergeEntity } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';

/**
 * Merging a duplicate into the work (or person) that survives (ADR-048). Everything
 * here runs inside one transaction. The duplicates and what they become are listed in
 * the temp table `merge_pairs(loser, survivor)`: the duplicate itself and, for works,
 * its children matched by season / episode / disc and track number (a series' seasons
 * and episodes, an album's tracks), merged one by one. Children only the duplicate
 * has move under the survivor. Every table that points at a work is then updated
 * through that table, with the collisions the unique keys would raise resolved first.
 */

export type LockedRow = {
  id: string;
  kind: string | null;
  title: string;
  parent_id: string | null;
  merged_into_id: string | null;
};

/** How far along a status is: the further one survives a merge. */
const STATUS_RANK = (column: string) =>
  sql.raw(
    `(CASE ${column} WHEN 'completed' THEN 4 WHEN 'in_progress' THEN 3 WHEN 'paused' THEN 2 WHEN 'dropped' THEN 1 ELSE 0 END)`,
  );

const ZERO: MergeCounts = {
  trackers: 0,
  diaryEntries: 0,
  backlogItems: 0,
  favourites: 0,
  reviews: 0,
  discussions: 0,
  listItems: 0,
  activities: 0,
  credits: 0,
  matchedChildren: 0,
  movedChildren: 0,
  reviewCollisions: 0,
  trackerCollisions: 0,
  listCollisions: 0,
};

async function scalar(tx: DbExecutor, query: ReturnType<typeof sql>): Promise<number> {
  const result = await tx.execute<{ n: number }>(query);
  return Number(result.rows[0]?.n ?? 0);
}

export const catalogMergeRepository = {
  /** One merge at a time, across processes; false when another is running. */
  async tryLock(tx: DbExecutor): Promise<boolean> {
    const result = await tx.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtextextended('catalog.merge', 0)) AS locked`,
    );
    return result.rows[0]!.locked;
  },

  /** The rows being merged, locked against changes for the length of the transaction. */
  async lockRows(tx: DbExecutor, entity: MergeEntity, ids: string[]): Promise<LockedRow[]> {
    const result =
      entity === 'media'
        ? await tx.execute<LockedRow>(sql`
            SELECT id, kind, title, parent_id, merged_into_id FROM media
            WHERE id = ANY(${sql.param(ids)}::uuid[]) ORDER BY id FOR NO KEY UPDATE`)
        : await tx.execute<LockedRow>(sql`
            SELECT id, NULL::text AS kind, name AS title, NULL::uuid AS parent_id, merged_into_id
            FROM people WHERE id = ANY(${sql.param(ids)}::uuid[]) ORDER BY id FOR NO KEY UPDATE`);
    return result.rows;
  },

  // ── Pairs ───────────────────────────────────────────────────────────────────

  async createMediaPairs(tx: DbExecutor, fromId: string, intoId: string): Promise<void> {
    await tx.execute(
      sql`CREATE TEMP TABLE merge_pairs (loser uuid PRIMARY KEY, survivor uuid NOT NULL) ON COMMIT DROP`,
    );
    await tx.execute(sql`
      WITH RECURSIVE tree(loser, survivor) AS (
        SELECT ${fromId}::uuid, ${intoId}::uuid
        UNION ALL
        SELECT lc.id, sc.id
        FROM tree t
        JOIN media lc ON lc.parent_id = t.loser
        JOIN media sc ON sc.parent_id = t.survivor
          AND sc.position = lc.position AND coalesce(sc.disc_number, 1) = coalesce(lc.disc_number, 1)
      )
      INSERT INTO merge_pairs SELECT loser, survivor FROM tree
    `);
  },

  async createPersonPairs(tx: DbExecutor, fromId: string, intoId: string): Promise<void> {
    await tx.execute(
      sql`CREATE TEMP TABLE merge_pairs (loser uuid PRIMARY KEY, survivor uuid NOT NULL) ON COMMIT DROP`,
    );
    await tx.execute(sql`INSERT INTO merge_pairs VALUES (${fromId}::uuid, ${intoId}::uuid)`);
  },

  // ── What would move ─────────────────────────────────────────────────────────

  async mediaCounts(tx: DbExecutor): Promise<MergeCounts> {
    return {
      trackers: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM user_media um JOIN merge_pairs p ON um.media_id = p.loser`,
      ),
      diaryEntries: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM diary_entries d JOIN merge_pairs p ON d.media_id = p.loser`,
      ),
      backlogItems: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM backlog_items b JOIN merge_pairs p ON b.media_id = p.loser`,
      ),
      favourites: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM profile_favourites f JOIN merge_pairs p ON f.media_id = p.loser`,
      ),
      reviews: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM reviews r JOIN merge_pairs p ON r.media_id = p.loser
            WHERE r.deleted_at IS NULL`,
      ),
      discussions: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM discussions d JOIN merge_pairs p ON d.media_id = p.loser
            WHERE d.deleted_at IS NULL`,
      ),
      listItems: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM list_items li JOIN merge_pairs p ON li.media_id = p.loser`,
      ),
      activities: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM activities a JOIN merge_pairs p ON a.media_id = p.loser`,
      ),
      credits: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM media_credits c JOIN merge_pairs p ON c.media_id = p.loser`,
      ),
      matchedChildren: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM merge_pairs p
            JOIN media m ON m.id = p.loser WHERE m.parent_id IS NOT NULL`,
      ),
      movedChildren: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM media c JOIN merge_pairs p ON c.parent_id = p.loser
            WHERE NOT EXISTS (SELECT 1 FROM merge_pairs q WHERE q.loser = c.id)`,
      ),
      reviewCollisions: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM reviews l JOIN merge_pairs p ON l.media_id = p.loser
            JOIN reviews s ON s.media_id = p.survivor AND s.user_id = l.user_id
            WHERE l.deleted_at IS NULL AND s.deleted_at IS NULL`,
      ),
      trackerCollisions: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM user_media l JOIN merge_pairs p ON l.media_id = p.loser
            JOIN user_media s ON s.media_id = p.survivor AND s.user_id = l.user_id`,
      ),
      listCollisions: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM list_items l JOIN merge_pairs p ON l.media_id = p.loser
            JOIN list_items s ON s.list_id = l.list_id AND s.media_id = p.survivor`,
      ),
    };
  },

  async personCounts(tx: DbExecutor): Promise<MergeCounts> {
    return {
      ...ZERO,
      discussions: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM discussions d JOIN merge_pairs p ON d.person_id = p.loser
            WHERE d.deleted_at IS NULL`,
      ),
      favourites: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM profile_favourites f JOIN merge_pairs p ON f.person_id = p.loser`,
      ),
      listItems: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM list_items li JOIN merge_pairs p ON li.person_id = p.loser`,
      ),
      credits: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM media_credits c JOIN merge_pairs p ON c.person_id = p.loser`,
      ),
      listCollisions: await scalar(
        tx,
        sql`SELECT count(*)::int AS n FROM list_items l JOIN merge_pairs p ON l.person_id = p.loser
            JOIN list_items s ON s.list_id = l.list_id AND s.person_id = p.survivor`,
      ),
    };
  },

  // ── Works ───────────────────────────────────────────────────────────────────

  /**
   * Moves everything of the duplicate work (and its matched children) onto the
   * survivor. Returns the ids of reviews the merge deleted (two reviews of the same
   * work by one person: the older goes), so their activity and notices can be retracted.
   */
  async mergeMedia(tx: DbExecutor): Promise<{ deletedReviews: string[] }> {
    // Children only the duplicate has move under the survivor.
    await tx.execute(sql`
      UPDATE media c SET parent_id = p.survivor
      FROM merge_pairs p
      WHERE c.parent_id = p.loser AND NOT EXISTS (SELECT 1 FROM merge_pairs q WHERE q.loser = c.id)
    `);

    // The diary is history: it moves whole.
    await tx.execute(sql`
      UPDATE diary_entries d SET media_id = p.survivor FROM merge_pairs p WHERE d.media_id = p.loser
    `);

    // Tracking state. Where a person has a row for both: the more recent rating, the further
    // status, liked if either, and the completions recounted from the (merged) diary.
    await tx.execute(sql`
      UPDATE user_media s SET
        status = CASE WHEN ${STATUS_RANK('l.status')} > ${STATUS_RANK('s.status')} THEN l.status ELSE s.status END,
        status_changed_at = CASE WHEN ${STATUS_RANK('l.status')} > ${STATUS_RANK('s.status')}
          THEN l.status_changed_at ELSE s.status_changed_at END,
        rating = CASE WHEN l.rated_at IS NOT NULL AND (s.rated_at IS NULL OR l.rated_at > s.rated_at)
          THEN l.rating ELSE s.rating END,
        rated_at = CASE WHEN l.rated_at IS NOT NULL AND (s.rated_at IS NULL OR l.rated_at > s.rated_at)
          THEN l.rated_at ELSE s.rated_at END,
        liked = s.liked OR l.liked,
        progress_count = greatest(s.progress_count, l.progress_count),
        first_completed_on = least(s.first_completed_on, l.first_completed_on),
        last_completed_on = greatest(s.last_completed_on, l.last_completed_on),
        updated_at = now()
      FROM user_media l JOIN merge_pairs p ON p.loser = l.media_id
      WHERE s.media_id = p.survivor AND s.user_id = l.user_id
    `);
    await tx.execute(sql`
      UPDATE user_media s SET completion_count = greatest(
        (SELECT count(*)::int FROM diary_entries d WHERE d.user_id = s.user_id AND d.media_id = s.media_id),
        CASE WHEN s.status = 'completed' THEN 1 ELSE 0 END)
      FROM merge_pairs p
      WHERE s.media_id = p.survivor
        AND EXISTS (SELECT 1 FROM user_media l WHERE l.media_id = p.loser AND l.user_id = s.user_id)
    `);
    await tx.execute(sql`
      DELETE FROM user_media l USING merge_pairs p
      WHERE l.media_id = p.loser
        AND EXISTS (SELECT 1 FROM user_media s WHERE s.user_id = l.user_id AND s.media_id = p.survivor)
    `);
    await tx.execute(
      sql`UPDATE user_media l SET media_id = p.survivor FROM merge_pairs p WHERE l.media_id = p.loser`,
    );

    // Backlog: the survivor's slot stays.
    await tx.execute(sql`
      DELETE FROM backlog_items l USING merge_pairs p
      WHERE l.media_id = p.loser
        AND EXISTS (SELECT 1 FROM backlog_items s WHERE s.user_id = l.user_id AND s.media_id = p.survivor)
    `);
    await tx.execute(
      sql`UPDATE backlog_items l SET media_id = p.survivor FROM merge_pairs p WHERE l.media_id = p.loser`,
    );

    await mergeFavourites(tx, 'media_id');

    // Reviews: one live review per person per work, so the older of two goes (its text with it).
    const doomed = await tx.execute<{ id: string }>(sql`
      WITH both_reviews AS (
        SELECT l.id AS loser_review, s.id AS survivor_review,
          coalesce(l.edited_at, l.published_at) > coalesce(s.edited_at, s.published_at) AS loser_newer
        FROM reviews l JOIN merge_pairs p ON p.loser = l.media_id
        JOIN reviews s ON s.media_id = p.survivor AND s.user_id = l.user_id
        WHERE l.deleted_at IS NULL AND s.deleted_at IS NULL
      ), older AS (
        SELECT CASE WHEN loser_newer THEN survivor_review ELSE loser_review END AS id FROM both_reviews
      )
      UPDATE reviews r SET deleted_at = now(), body = '', rating = NULL, diary_entry_id = NULL
      FROM older WHERE r.id = older.id
      RETURNING r.id
    `);
    await tx.execute(
      sql`UPDATE reviews r SET media_id = p.survivor FROM merge_pairs p WHERE r.media_id = p.loser`,
    );
    await tx.execute(sql`
      UPDATE reviews r SET spoiler_through_media_id = p.survivor
      FROM merge_pairs p WHERE r.spoiler_through_media_id = p.loser
    `);

    // Discussions follow the work (nothing about them can collide: there is no limit per person).
    await tx.execute(
      sql`UPDATE discussions d SET media_id = p.survivor FROM merge_pairs p WHERE d.media_id = p.loser`,
    );
    await tx.execute(sql`
      UPDATE discussions d SET spoiler_through_media_id = p.survivor
      FROM merge_pairs p WHERE d.spoiler_through_media_id = p.loser
    `);

    // Lists: a work twice in one list keeps the survivor's place; every touched list counts again
    // and changes version, so an editor with the list open is told.
    await tx.execute(sql`
      CREATE TEMP TABLE merge_lists ON COMMIT DROP AS
      SELECT DISTINCT li.list_id FROM list_items li JOIN merge_pairs p ON li.media_id = p.loser
      UNION SELECT l.id FROM lists l JOIN merge_pairs p ON l.cover_media_id = p.loser
    `);
    await tx.execute(sql`
      DELETE FROM list_items li USING merge_pairs p
      WHERE li.media_id = p.loser
        AND EXISTS (SELECT 1 FROM list_items s WHERE s.list_id = li.list_id AND s.media_id = p.survivor)
    `);
    await tx.execute(
      sql`UPDATE list_items li SET media_id = p.survivor FROM merge_pairs p WHERE li.media_id = p.loser`,
    );
    await tx.execute(
      sql`UPDATE lists l SET cover_media_id = p.survivor FROM merge_pairs p WHERE l.cover_media_id = p.loser`,
    );
    await recountLists(tx);

    // What people did shows under the survivor.
    await tx.execute(sql`
      UPDATE activities a SET media_id = p.survivor
      FROM merge_pairs p WHERE a.media_id = p.loser AND a.verb IN ('logged', 'reviewed')
    `);
    await tx.execute(sql`
      DELETE FROM activities a USING merge_pairs p
      WHERE a.verb = 'rated' AND a.entity_id = p.loser
        AND EXISTS (SELECT 1 FROM activities s
                    WHERE s.dedupe_key = 'rated:' || a.actor_id::text || ':' || p.survivor::text)
    `);
    await tx.execute(sql`
      UPDATE activities a SET entity_id = p.survivor, media_id = p.survivor,
        dedupe_key = 'rated:' || a.actor_id::text || ':' || p.survivor::text
      FROM merge_pairs p WHERE a.verb = 'rated' AND a.entity_id = p.loser
    `);

    // The catalog itself.
    await tx.execute(sql`
      DELETE FROM media_credits c USING merge_pairs p
      WHERE c.media_id = p.loser AND EXISTS (
        SELECT 1 FROM media_credits s
        WHERE s.media_id = p.survivor AND s.person_id = c.person_id AND s.role = c.role
          AND coalesce(s.character_name, '') = coalesce(c.character_name, '') AND s.source = c.source)
    `);
    await tx.execute(
      sql`UPDATE media_credits c SET media_id = p.survivor FROM merge_pairs p WHERE c.media_id = p.loser`,
    );
    await tx.execute(sql`
      DELETE FROM media_genres g USING merge_pairs p
      WHERE g.media_id = p.loser
        AND EXISTS (SELECT 1 FROM media_genres s WHERE s.media_id = p.survivor AND s.genre_id = g.genre_id)
    `);
    await tx.execute(
      sql`UPDATE media_genres g SET media_id = p.survivor FROM merge_pairs p WHERE g.media_id = p.loser`,
    );
    await tx.execute(sql`
      CREATE TEMP TABLE merge_relations ON COMMIT DROP AS
      SELECT coalesce(pf.survivor, r.from_media_id) AS from_id, coalesce(pt.survivor, r.to_media_id) AS to_id,
        r.type, min(r.position) AS position, min(r.source) AS source
      FROM media_relations r
      LEFT JOIN merge_pairs pf ON pf.loser = r.from_media_id
      LEFT JOIN merge_pairs pt ON pt.loser = r.to_media_id
      WHERE pf.loser IS NOT NULL OR pt.loser IS NOT NULL
      GROUP BY 1, 2, 3
    `);
    await tx.execute(sql`
      DELETE FROM media_relations r
      WHERE r.from_media_id IN (SELECT loser FROM merge_pairs) OR r.to_media_id IN (SELECT loser FROM merge_pairs)
    `);
    await tx.execute(sql`
      INSERT INTO media_relations (from_media_id, to_media_id, type, position, source)
      SELECT from_id, to_id, type, position, source FROM merge_relations WHERE from_id <> to_id
      ON CONFLICT DO NOTHING
    `);
    await tx.execute(
      sql`UPDATE external_ids e SET media_id = p.survivor FROM merge_pairs p WHERE e.media_id = p.loser`,
    );

    // Moods: people's tags move to the survivor (one tag per person and mood), the duplicate has
    // no moods of its own any more, and the survivor's votes are counted again. Its genres were
    // just merged, so the hourly job re-derives what they suggest.
    await tx.execute(sql`
      DELETE FROM media_tag_votes l USING merge_pairs p
      WHERE l.media_id = p.loser AND EXISTS (SELECT 1 FROM media_tag_votes s
        WHERE s.media_id = p.survivor AND s.mood_id = l.mood_id AND s.user_id = l.user_id)
    `);
    await tx.execute(
      sql`UPDATE media_tag_votes l SET media_id = p.survivor FROM merge_pairs p WHERE l.media_id = p.loser`,
    );
    await tx.execute(sql`DELETE FROM media_moods m USING merge_pairs p WHERE m.media_id = p.loser`);
    await tx.execute(sql`
      INSERT INTO media_moods (media_id, mood_id, votes)
      SELECT v.media_id, v.mood_id, count(*)::int
      FROM media_tag_votes v JOIN users u ON u.id = v.user_id AND u.status <> 'banned'
      WHERE v.media_id IN (SELECT survivor FROM merge_pairs)
      GROUP BY v.media_id, v.mood_id
      ON CONFLICT (media_id, mood_id) DO UPDATE SET votes = EXCLUDED.votes, updated_at = now()
    `);

    // What people hid from their picks follows the work; the stored picks of the duplicate go.
    await tx.execute(sql`
      DELETE FROM recommendation_feedback l USING merge_pairs p
      WHERE l.media_id = p.loser AND EXISTS (SELECT 1 FROM recommendation_feedback s
        WHERE s.user_id = l.user_id AND s.media_id = p.survivor)
    `);
    await tx.execute(
      sql`UPDATE recommendation_feedback l SET media_id = p.survivor FROM merge_pairs p WHERE l.media_id = p.loser`,
    );
    await tx.execute(
      sql`DELETE FROM recommendations r USING merge_pairs p WHERE r.media_id = p.loser`,
    );

    // The survivor keeps its own description and picks up what only the duplicate had.
    await tx.execute(sql`
      UPDATE media s SET
        original_title = coalesce(s.original_title, l.original_title),
        overview = coalesce(s.overview, l.overview),
        tagline = coalesce(s.tagline, l.tagline),
        release_date = coalesce(s.release_date, l.release_date),
        release_year = coalesce(s.release_year, l.release_year),
        runtime_minutes = coalesce(s.runtime_minutes, l.runtime_minutes),
        duration_ms = coalesce(s.duration_ms, l.duration_ms),
        original_language = coalesce(s.original_language, l.original_language),
        poster_url = coalesce(s.poster_url, l.poster_url),
        backdrop_url = coalesce(s.backdrop_url, l.backdrop_url)
      FROM merge_pairs p JOIN media l ON l.id = p.loser
      WHERE s.id = p.survivor
    `);

    // The duplicates become redirects; anything already redirecting to one follows on (one hop, always).
    await tx.execute(
      sql`UPDATE media m SET merged_into_id = p.survivor FROM merge_pairs p WHERE m.id = p.loser`,
    );
    await tx.execute(sql`
      UPDATE media m SET merged_into_id = p.survivor
      FROM merge_pairs p
      WHERE m.merged_into_id = p.loser AND m.id NOT IN (SELECT loser FROM merge_pairs)
    `);
    await tx.execute(sql`
      UPDATE media m SET child_count = (SELECT count(*)::int FROM media c WHERE c.parent_id = m.id)
      WHERE m.id IN (SELECT loser FROM merge_pairs UNION SELECT survivor FROM merge_pairs)
    `);
    // A work's review count: the live, visible reviews that are now its own.
    await tx.execute(sql`
      INSERT INTO media_stats (media_id) SELECT survivor FROM merge_pairs ON CONFLICT (media_id) DO NOTHING
    `);
    await tx.execute(sql`
      UPDATE media_stats ms SET updated_at = now(), review_count = (
        SELECT count(*)::int FROM reviews r
        WHERE r.media_id = ms.media_id AND r.deleted_at IS NULL AND r.moderation_state = 'visible')
      WHERE ms.media_id IN (SELECT loser FROM merge_pairs UNION SELECT survivor FROM merge_pairs)
    `);
    return { deletedReviews: doomed.rows.map((row) => row.id) };
  },

  /** Every work (duplicate and survivor) the merge touched, for recomputing their aggregates. */
  async touchedWorks(tx: DbExecutor): Promise<string[]> {
    const result = await tx.execute<{ id: string }>(
      sql`SELECT loser AS id FROM merge_pairs UNION SELECT survivor FROM merge_pairs`,
    );
    return result.rows.map((row) => row.id);
  },

  // ── People ──────────────────────────────────────────────────────────────────

  async mergePerson(tx: DbExecutor): Promise<void> {
    await tx.execute(sql`
      DELETE FROM media_credits c USING merge_pairs p
      WHERE c.person_id = p.loser AND EXISTS (
        SELECT 1 FROM media_credits s
        WHERE s.person_id = p.survivor AND s.media_id = c.media_id AND s.role = c.role
          AND coalesce(s.character_name, '') = coalesce(c.character_name, '') AND s.source = c.source)
    `);
    await tx.execute(
      sql`UPDATE media_credits c SET person_id = p.survivor FROM merge_pairs p WHERE c.person_id = p.loser`,
    );
    await mergeFavourites(tx, 'person_id');

    // Discussions about the person follow them.
    await tx.execute(
      sql`UPDATE discussions d SET person_id = p.survivor FROM merge_pairs p WHERE d.person_id = p.loser`,
    );

    await tx.execute(sql`
      CREATE TEMP TABLE merge_lists ON COMMIT DROP AS
      SELECT DISTINCT li.list_id FROM list_items li JOIN merge_pairs p ON li.person_id = p.loser
    `);
    await tx.execute(sql`
      DELETE FROM list_items li USING merge_pairs p
      WHERE li.person_id = p.loser
        AND EXISTS (SELECT 1 FROM list_items s WHERE s.list_id = li.list_id AND s.person_id = p.survivor)
    `);
    await tx.execute(
      sql`UPDATE list_items li SET person_id = p.survivor FROM merge_pairs p WHERE li.person_id = p.loser`,
    );
    await recountLists(tx);

    await tx.execute(
      sql`UPDATE external_ids e SET person_id = p.survivor FROM merge_pairs p WHERE e.person_id = p.loser`,
    );
    await tx.execute(sql`
      UPDATE people s SET
        sort_name = coalesce(s.sort_name, l.sort_name), bio = coalesce(s.bio, l.bio),
        image_url = coalesce(s.image_url, l.image_url), born_on = coalesce(s.born_on, l.born_on),
        died_on = coalesce(s.died_on, l.died_on), formed_year = coalesce(s.formed_year, l.formed_year),
        disbanded_year = coalesce(s.disbanded_year, l.disbanded_year), country = coalesce(s.country, l.country)
      FROM merge_pairs p JOIN people l ON l.id = p.loser
      WHERE s.id = p.survivor
    `);
    await tx.execute(
      sql`UPDATE people m SET merged_into_id = p.survivor FROM merge_pairs p WHERE m.id = p.loser`,
    );
    await tx.execute(sql`
      UPDATE people m SET merged_into_id = p.survivor
      FROM merge_pairs p WHERE m.merged_into_id = p.loser AND m.id NOT IN (SELECT loser FROM merge_pairs)
    `);
  },

  // ── The log ─────────────────────────────────────────────────────────────────

  async insertLog(
    tx: DbExecutor,
    entry: {
      entity: MergeEntity;
      fromId: string;
      intoId: string;
      fromTitle: string;
      intoTitle: string;
      actorId: string;
      note: string | null;
      counts: MergeCounts;
    },
  ): Promise<string> {
    const result = await tx.execute<{ id: string }>(sql`
      INSERT INTO catalog_merges (entity, from_id, into_id, from_title, into_title, actor_id, note, moved)
      VALUES (${entry.entity}, ${entry.fromId}::uuid, ${entry.intoId}::uuid, ${entry.fromTitle},
        ${entry.intoTitle}, ${entry.actorId}::uuid, ${entry.note}, ${JSON.stringify(entry.counts)}::jsonb)
      RETURNING id
    `);
    return result.rows[0]!.id;
  },

  async logPage(
    db: DbExecutor,
    after: { at: string; id: string } | null,
    limit: number,
  ): Promise<
    Array<{
      id: string;
      entity: MergeEntity;
      from_id: string;
      into_id: string;
      from_title: string;
      into_title: string;
      actor_id: string | null;
      note: string | null;
      moved: Record<string, number>;
      created_at: string;
    }>
  > {
    const result = await db.execute<{
      id: string;
      entity: MergeEntity;
      from_id: string;
      into_id: string;
      from_title: string;
      into_title: string;
      actor_id: string | null;
      note: string | null;
      moved: Record<string, number>;
      created_at: string;
    }>(sql`
      SELECT id, entity, from_id, into_id, from_title, into_title, actor_id, note, moved,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
      FROM catalog_merges
      WHERE ${after ? sql`(created_at, id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql`TRUE`}
      ORDER BY created_at DESC NULLS LAST, id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** Works that look like this one: same kind, a similar title, not the work itself. */
  async similarMedia(db: DbExecutor, id: string, limit: number): Promise<string[]> {
    const result = await db.execute<{ id: string }>(sql`
      SELECT c.id
      FROM media w
      JOIN media c ON c.kind = w.kind AND c.id <> w.id AND c.parent_id IS NULL AND c.merged_into_id IS NULL
      WHERE w.id = ${id}::uuid
        AND (immutable_unaccent(lower(c.title)) % immutable_unaccent(lower(w.title))
          OR c.search_vector @@ plainto_tsquery('simple', immutable_unaccent(w.title)))
      ORDER BY similarity(immutable_unaccent(lower(c.title)), immutable_unaccent(lower(w.title))) DESC,
        (c.release_year IS NOT DISTINCT FROM w.release_year) DESC, c.id
      LIMIT ${limit}
    `);
    return result.rows.map((row) => row.id);
  },

  async similarPeople(db: DbExecutor, id: string, limit: number): Promise<string[]> {
    const result = await db.execute<{ id: string }>(sql`
      SELECT c.id
      FROM people w
      JOIN people c ON c.id <> w.id AND c.merged_into_id IS NULL
      WHERE w.id = ${id}::uuid
        AND (immutable_unaccent(lower(c.name)) % immutable_unaccent(lower(w.name))
          OR c.search_vector @@ plainto_tsquery('simple', immutable_unaccent(w.name)))
      ORDER BY similarity(immutable_unaccent(lower(c.name)), immutable_unaccent(lower(w.name))) DESC, c.id
      LIMIT ${limit}
    `);
    return result.rows.map((row) => row.id);
  },
};

/**
 * Favourites that point at the duplicate point at the survivor; a person who has both in
 * one shelf keeps the survivor's place, and the shelf is renumbered without the gap.
 */
async function mergeFavourites(tx: DbExecutor, column: 'media_id' | 'person_id'): Promise<void> {
  const col = sql.raw(column);
  await tx.execute(sql`
    CREATE TEMP TABLE merge_shelves ON COMMIT DROP AS
    SELECT DISTINCT f.user_id, f.category FROM profile_favourites f JOIN merge_pairs p ON f.${col} = p.loser
  `);
  await tx.execute(sql`
    DELETE FROM profile_favourites f USING merge_pairs p
    WHERE f.${col} = p.loser AND EXISTS (
      SELECT 1 FROM profile_favourites s
      WHERE s.user_id = f.user_id AND s.category = f.category AND s.${col} = p.survivor)
  `);
  await tx.execute(
    sql`UPDATE profile_favourites f SET ${col} = p.survivor FROM merge_pairs p WHERE f.${col} = p.loser`,
  );
  // Renumber the shelves that changed: out, then back in (the positions are a primary key).
  await tx.execute(sql`
    CREATE TEMP TABLE merge_shelf_rows ON COMMIT DROP AS
    SELECT f.user_id, f.category, row_number() OVER (PARTITION BY f.user_id, f.category ORDER BY f.position) AS position,
      f.media_id, f.person_id, f.created_at
    FROM profile_favourites f
    WHERE (f.user_id, f.category) IN (SELECT user_id, category FROM merge_shelves)
  `);
  await tx.execute(sql`
    DELETE FROM profile_favourites f
    WHERE (f.user_id, f.category) IN (SELECT user_id, category FROM merge_shelves)
  `);
  await tx.execute(sql`
    INSERT INTO profile_favourites (user_id, category, position, media_id, person_id, created_at)
    SELECT user_id, category, position, media_id, person_id, created_at FROM merge_shelf_rows
  `);
}

/** Lists the merge touched count their items again and move to a new version. */
async function recountLists(tx: DbExecutor): Promise<void> {
  await tx.execute(sql`
    UPDATE lists l SET
      item_count = (SELECT count(*)::int FROM list_items li WHERE li.list_id = l.id),
      version = l.version + 1, edited_at = now(), updated_at = now()
    WHERE l.id IN (SELECT list_id FROM merge_lists)
  `);
}
