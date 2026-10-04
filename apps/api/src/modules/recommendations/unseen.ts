import { sql, type SQL } from 'drizzle-orm';

/**
 * SQL for "this work is not yet part of the viewer's own life on Rewatch": they have no
 * status, rating or like on it, no diary entry, it is not in their backlog, and they have not
 * hidden it from their picks. Picks and mood pages leave everything else out. The work is
 * `m` (a top-level film, series or album); every test is a primary-key or index probe.
 */
export function notYetMine(viewerId: string, work = 'm'): SQL {
  const id = sql.raw(`${work}.id`);
  return sql`(
    NOT EXISTS (SELECT 1 FROM user_media um
      WHERE um.user_id = ${viewerId}::uuid AND um.media_id = ${id}
        AND (um.status IS NOT NULL OR um.rating IS NOT NULL OR um.liked))
    AND NOT EXISTS (SELECT 1 FROM diary_entries de
      WHERE de.user_id = ${viewerId}::uuid AND de.media_id = ${id})
    AND NOT EXISTS (SELECT 1 FROM backlog_items b
      WHERE b.user_id = ${viewerId}::uuid AND b.media_id = ${id})
    AND NOT EXISTS (SELECT 1 FROM recommendation_feedback rf
      WHERE rf.user_id = ${viewerId}::uuid AND rf.media_id = ${id})
  )`;
}
