import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';

export interface AvailabilityTarget {
  id: string;
  kind: string;
  title: string;
  releaseYear: number | null;
  attributes: Record<string, string | number | boolean>;
  /** The film or series a season or episode belongs to, the album a song is on. */
  rootId: string | null;
  isAdult: boolean;
  mergedIntoId: string | null;
}

export interface CachedAvailability {
  source: string;
  payload: unknown;
  fetchedAt: Date;
  expiresAt: Date;
}

export const availabilityRepository = {
  async target(db: DbExecutor, id: string): Promise<AvailabilityTarget | undefined> {
    const result = await db.execute<{
      id: string;
      kind: string;
      title: string;
      release_year: number | null;
      attributes: Record<string, string | number | boolean>;
      root_id: string | null;
      is_adult: boolean;
      merged_into_id: string | null;
    }>(sql`
      SELECT m.id, m.kind, m.title, m.release_year, m.attributes, m.is_adult, m.merged_into_id,
             coalesce(p2.id, p1.id) AS root_id
      FROM media m
      LEFT JOIN media p1 ON p1.id = m.parent_id
      LEFT JOIN media p2 ON p2.id = p1.parent_id
      WHERE m.id = ${id}
    `);
    const row = result.rows[0];
    return row
      ? {
          id: row.id,
          kind: row.kind,
          title: row.title,
          releaseYear: row.release_year,
          attributes: row.attributes,
          rootId: row.root_id,
          isAdult: row.is_adult,
          mergedIntoId: row.merged_into_id,
        }
      : undefined;
  },

  /** The namespaced ids the work has at its sources (`tmdb:movie`, `anilist`…). */
  async externalIds(
    db: DbExecutor,
    mediaId: string,
  ): Promise<Array<{ namespace: string; id: string }>> {
    const result = await db.execute<{ namespace: string; external_id: string }>(sql`
      SELECT namespace, external_id FROM external_ids WHERE media_id = ${mediaId}
    `);
    return result.rows.map((row) => ({ namespace: row.namespace, id: row.external_id }));
  },

  /** Who made it, for a search link: the primary artists, else the first credited. */
  async artistNames(db: DbExecutor, mediaId: string): Promise<string[]> {
    const result = await db.execute<{ name: string }>(sql`
      SELECT p.name FROM media_credits c JOIN people p ON p.id = c.person_id
      WHERE c.media_id = ${mediaId} AND c.role = 'artist'
      ORDER BY c.is_primary DESC, c.position LIMIT 2
    `);
    return result.rows.map((row) => row.name);
  },

  async cached(db: DbExecutor, mediaId: string): Promise<CachedAvailability | undefined> {
    const result = await db.execute<{
      source: string;
      payload: unknown;
      fetched_at: string;
      expires_at: string;
    }>(sql`
      SELECT source, payload, fetched_at, expires_at FROM media_availability WHERE media_id = ${mediaId}
    `);
    const row = result.rows[0];
    return row
      ? {
          source: row.source,
          payload: row.payload,
          fetchedAt: new Date(row.fetched_at),
          expiresAt: new Date(row.expires_at),
        }
      : undefined;
  },

  async save(
    db: DbExecutor,
    mediaId: string,
    source: string,
    payload: unknown,
    expiresAt: Date,
  ): Promise<void> {
    await db.execute(sql`
      INSERT INTO media_availability (media_id, source, payload, fetched_at, expires_at)
      VALUES (${mediaId}, ${source}, ${JSON.stringify(payload)}::jsonb, now(), ${expiresAt.toISOString()}::timestamptz)
      ON CONFLICT (media_id) DO UPDATE
        SET source = EXCLUDED.source, payload = EXCLUDED.payload,
            fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at
    `);
  },

  /** Rows nobody asked for in a long time are not worth keeping (the next page asks again). */
  async prune(db: DbExecutor, olderThanDays: number): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM media_availability WHERE expires_at < now() - make_interval(days => ${olderThanDays})
    `);
    return result.rowCount ?? 0;
  },
};
