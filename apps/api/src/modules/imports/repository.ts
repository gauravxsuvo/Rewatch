import type { ImportItem, ImportSource, ImportStatus } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import type { ImportItemState } from '../../db/schema/imports';
import { titleKey } from './match';

export type ImportRow = {
  id: string;
  user_id: string;
  source: ImportSource;
  status: ImportStatus;
  total: number;
  processed: number;
  imported: number;
  added: number;
  not_found: number;
  failed: number;
  /** UTC ISO 8601. */
  created_at: string;
  finished_at: string | null;
};

export type ItemRow = {
  id: string;
  import_id: string;
  position: number;
  name: string;
  year: number | null;
  payload: ImportItem;
  attempts: number;
};

export type UnmatchedRow = { name: string; year: number | null; reason: string | null };

const iso = (column: string) =>
  sql.raw(`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

const COLUMNS = sql`
  i.id, i.user_id, i.source, i.status, i.total, i.processed, i.imported, i.added, i.not_found,
  i.failed, ${iso('i.created_at')} AS created_at,
  CASE WHEN i.finished_at IS NULL THEN NULL ELSE ${iso('i.finished_at')} END AS finished_at`;

/** Items go in this many to a statement. */
const INSERT_CHUNK = 400;

export const importsRepository = {
  /** The import of a person that is still queued or running, if any. */
  async open(db: DbExecutor, userId: string): Promise<ImportRow | undefined> {
    const result = await db.execute<ImportRow>(sql`
      SELECT ${COLUMNS} FROM imports i
      WHERE i.user_id = ${userId} AND i.status IN ('queued', 'running')
    `);
    return result.rows[0];
  },

  async startedSince(db: DbExecutor, userId: string, hours: number): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM imports
      WHERE user_id = ${userId} AND created_at > now() - make_interval(hours => ${hours})
    `);
    return result.rows[0]?.n ?? 0;
  },

  async insert(
    db: DbExecutor,
    values: { userId: string; source: ImportSource; total: number },
  ): Promise<ImportRow> {
    const result = await db.execute<ImportRow>(sql`
      INSERT INTO imports AS i (user_id, source, total)
      VALUES (${values.userId}, ${values.source}, ${values.total})
      RETURNING ${COLUMNS}
    `);
    return result.rows[0]!;
  },

  /** The films of an import, in the order of the file. */
  async insertItems(db: DbExecutor, importId: string, items: ImportItem[]): Promise<void> {
    for (let from = 0; from < items.length; from += INSERT_CHUNK) {
      const rows = items.slice(from, from + INSERT_CHUNK).map((item, index) => ({
        position: from + index,
        name: item.name,
        year: item.year,
        payload: item,
      }));
      await db.execute(sql`
        INSERT INTO import_items (import_id, position, name, year, payload)
        SELECT ${importId}, x.position, x.name, x.year, x.payload
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS x(position int, name text, year int, payload jsonb)
      `);
    }
  },

  /**
   * Takes the import for a worker for a while: only if it is open and nobody else holds it.
   * The first claim starts it.
   */
  async claim(db: DbExecutor, id: string, leaseSeconds: number): Promise<ImportRow | undefined> {
    const result = await db.execute<ImportRow>(sql`
      UPDATE imports i
      SET status = 'running', started_at = coalesce(started_at, now()),
          lease_until = now() + make_interval(secs => ${leaseSeconds})
      WHERE i.id = ${id} AND i.status IN ('queued', 'running')
        AND (i.lease_until IS NULL OR i.lease_until < now())
      RETURNING ${COLUMNS}
    `);
    return result.rows[0];
  },

  /** Extends the lease; false once the import is no longer running (it was cancelled). */
  async renew(db: DbExecutor, id: string, leaseSeconds: number): Promise<boolean> {
    const result = await db.execute(sql`
      UPDATE imports SET lease_until = now() + make_interval(secs => ${leaseSeconds})
      WHERE id = ${id} AND status = 'running'
    `);
    return (result.rowCount ?? 0) > 0;
  },

  async release(db: DbExecutor, id: string): Promise<void> {
    await db.execute(sql`UPDATE imports SET lease_until = NULL WHERE id = ${id}`);
  },

  async finish(db: DbExecutor, id: string, status: 'done' | 'failed'): Promise<void> {
    await db.execute(sql`
      UPDATE imports SET status = ${status}, finished_at = now(), lease_until = NULL
      WHERE id = ${id} AND status IN ('queued', 'running')
    `);
  },

  /** The next films to do: the ones that never failed first, in file order. */
  async nextItems(db: DbExecutor, importId: string, limit: number, maxAttempts: number) {
    const result = await db.execute<ItemRow>(sql`
      SELECT id, import_id, position, name, year, payload, attempts
      FROM import_items
      WHERE import_id = ${importId} AND state = 'pending' AND attempts < ${maxAttempts}
      ORDER BY attempts, position
      LIMIT ${limit}
    `);
    return result.rows;
  },

  /** A try that ended because the provider was down: it counts, and the film stays to do. */
  async countAttempt(db: DbExecutor, itemId: string): Promise<number> {
    const result = await db.execute<{ attempts: number }>(sql`
      UPDATE import_items SET attempts = attempts + 1 WHERE id = ${itemId} AND state = 'pending'
      RETURNING attempts
    `);
    return result.rows[0]?.attempts ?? 0;
  },

  /**
   * Records how a film ended, and moves the import's counters with it. Only a film still
   * pending is settled, so a film is never counted twice.
   */
  async settle(
    db: DbExecutor,
    item: { id: string; importId: string },
    outcome: {
      state: Exclude<ImportItemState, 'pending'>;
      mediaId: string | null;
      reason: string | null;
      added: boolean;
    },
  ): Promise<void> {
    const moved = await db.execute(sql`
      UPDATE import_items
      SET state = ${outcome.state}, media_id = ${outcome.mediaId}, reason = ${outcome.reason}
      WHERE id = ${item.id} AND state = 'pending'
    `);
    if ((moved.rowCount ?? 0) === 0) return;
    await db.execute(sql`
      UPDATE imports SET
        processed = processed + 1,
        imported = imported + ${outcome.state === 'done' ? 1 : 0},
        added = added + ${outcome.state === 'done' && outcome.added ? 1 : 0},
        not_found = not_found + ${outcome.state === 'not_found' ? 1 : 0},
        failed = failed + ${outcome.state === 'failed' ? 1 : 0}
      WHERE id = ${item.importId}
    `);
  },

  async latest(db: DbExecutor, userId: string): Promise<ImportRow | undefined> {
    const result = await db.execute<ImportRow>(sql`
      SELECT ${COLUMNS} FROM imports i
      WHERE i.user_id = ${userId}
      ORDER BY i.created_at DESC, i.id DESC LIMIT 1
    `);
    return result.rows[0];
  },

  /** The films that were not imported, in file order. */
  async unmatched(db: DbExecutor, importId: string, limit: number): Promise<UnmatchedRow[]> {
    const result = await db.execute<UnmatchedRow>(sql`
      SELECT name, year, reason FROM import_items
      WHERE import_id = ${importId} AND state IN ('not_found', 'failed')
      ORDER BY position LIMIT ${limit}
    `);
    return result.rows;
  },

  /** Cancels an open import of this person's; false if there was none. */
  async cancel(db: DbExecutor, userId: string, id: string): Promise<boolean> {
    const result = await db.execute(sql`
      UPDATE imports SET status = 'cancelled', finished_at = now(), lease_until = NULL
      WHERE id = ${id} AND user_id = ${userId} AND status IN ('queued', 'running')
    `);
    return (result.rowCount ?? 0) > 0;
  },

  /**
   * A film already in the catalog by its title (case, accents and punctuation aside) and a year
   * within one, the closest year first. Adult works and merged-away duplicates are not offered,
   * because they cannot be tracked.
   */
  async findFilm(db: DbExecutor, name: string, year: number | null): Promise<string | undefined> {
    const key = titleKey(name);
    if (key === '') return undefined;
    const result = await db.execute<{ id: string }>(sql`
      SELECT m.id FROM media m
      WHERE m.kind = 'film' AND m.parent_id IS NULL AND m.merged_into_id IS NULL AND NOT m.is_adult
        AND (
          regexp_replace(lower(immutable_unaccent(m.title)), '[^a-z0-9]+', '', 'g') = ${key}
          OR (m.original_title IS NOT NULL AND
              regexp_replace(lower(immutable_unaccent(m.original_title)), '[^a-z0-9]+', '', 'g') = ${key})
        )
        AND (${year}::int IS NULL OR m.release_year IS NULL OR abs(m.release_year - ${year}::int) <= 1)
      ORDER BY abs(coalesce(m.release_year, ${year}::int, 0) - coalesce(${year}::int, 0)), m.id
      LIMIT 1
    `);
    return result.rows[0]?.id;
  },

  /** Imports finished (or given up on) this long ago go, with their films. */
  async prune(db: DbExecutor, days: number): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM imports
      WHERE status IN ('done', 'failed', 'cancelled')
        AND finished_at < now() - make_interval(days => ${days})
    `);
    return result.rowCount ?? 0;
  },

  /** Imports nobody has worked on for this long are closed, so a person can start another. */
  async failStale(db: DbExecutor, days: number): Promise<number> {
    const result = await db.execute(sql`
      UPDATE imports SET status = 'failed', finished_at = now(), lease_until = NULL
      WHERE status IN ('queued', 'running') AND created_at < now() - make_interval(days => ${days})
    `);
    return result.rowCount ?? 0;
  },
};
