import type { MediaKind } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { RELEASE_SORT } from '../media/repository';

export type BacklogRow = {
  media_id: string;
  position: string;
  note: string | null;
  /** UTC ISO 8601, microsecond precision. */
  added_at: string;
};

export type BacklogSort = 'position' | 'added' | 'release' | 'popularity';

/** A listed item with the value its page was ordered by, for the cursor. */
export type BacklogListRow = BacklogRow & { sort_key: string };

const ADDED_AT = sql`to_char(b.added_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const COLUMNS = sql`b.media_id, b.position, b.note, ${ADDED_AT} AS added_at`;

/** How each sort orders and pages: the key expression, its SQL type, and the direction. */
const SORTS: Record<BacklogSort, { key: SQL; type: SQL; descending: boolean }> = {
  position: { key: sql`b.position COLLATE "C"`, type: sql`text COLLATE "C"`, descending: false },
  added: { key: sql`b.added_at`, type: sql`timestamptz`, descending: true },
  release: { key: sql`${RELEASE_SORT}`, type: sql`date`, descending: true },
  // Until Phase 11's popularity score: how many people have completed it.
  popularity: { key: sql`coalesce(ms.completed_count, 0)`, type: sql`int`, descending: true },
};

export const backlogRepository = {
  async find(db: DbExecutor, userId: string, mediaId: string): Promise<BacklogRow | undefined> {
    const result = await db.execute<BacklogRow>(sql`
      SELECT ${COLUMNS} FROM backlog_items b WHERE b.user_id = ${userId} AND b.media_id = ${mediaId}
    `);
    return result.rows[0];
  },

  async count(db: DbExecutor, userId: string): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM backlog_items WHERE user_id = ${userId}
    `);
    return result.rows[0]!.n;
  },

  async insert(
    db: DbExecutor,
    userId: string,
    mediaId: string,
    position: string,
    note: string | null,
  ): Promise<BacklogRow> {
    const result = await db.execute<BacklogRow>(sql`
      INSERT INTO backlog_items AS b (user_id, media_id, position, note)
      VALUES (${userId}, ${mediaId}, ${position}, ${note}::text)
      RETURNING ${COLUMNS}
    `);
    return result.rows[0]!;
  },

  /** `undefined` leaves a field alone; `null` clears the note. */
  async update(
    db: DbExecutor,
    userId: string,
    mediaId: string,
    changes: { position?: string; note?: string | null },
  ): Promise<BacklogRow> {
    const result = await db.execute<BacklogRow>(sql`
      UPDATE backlog_items b SET
        position = CASE WHEN ${changes.position !== undefined} THEN ${changes.position ?? ''}::text ELSE b.position END,
        note = CASE WHEN ${changes.note !== undefined} THEN ${changes.note ?? null}::text ELSE b.note END
      WHERE b.user_id = ${userId} AND b.media_id = ${mediaId}
      RETURNING ${COLUMNS}
    `);
    return result.rows[0]!;
  },

  async delete(db: DbExecutor, userId: string, mediaId: string): Promise<boolean> {
    const result = await db.execute(sql`
      DELETE FROM backlog_items WHERE user_id = ${userId} AND media_id = ${mediaId}
    `);
    return (result.rowCount ?? 0) > 0;
  },

  /** The smallest / largest order key, ignoring one item (the one being moved). */
  async edgeKey(
    db: DbExecutor,
    userId: string,
    edge: 'first' | 'last',
    exclude?: string,
  ): Promise<string | null> {
    const result = await db.execute<{ position: string }>(sql`
      SELECT position FROM backlog_items
      WHERE user_id = ${userId} ${exclude ? sql`AND media_id <> ${exclude}` : sql``}
      ORDER BY position COLLATE "C" ${edge === 'first' ? sql`ASC` : sql`DESC`} NULLS LAST
      LIMIT 1
    `);
    return result.rows[0]?.position ?? null;
  },

  /** The nearest key above (`next`) or below (`previous`) `key`, ignoring one item. */
  async neighbourKey(
    db: DbExecutor,
    userId: string,
    key: string,
    side: 'next' | 'previous',
    exclude: string | undefined,
  ): Promise<string | null> {
    const result = await db.execute<{ position: string }>(sql`
      SELECT position FROM backlog_items
      WHERE user_id = ${userId} ${exclude ? sql`AND media_id <> ${exclude}` : sql``}
        AND position COLLATE "C" ${side === 'next' ? sql`>` : sql`<`} ${key}::text COLLATE "C"
      ORDER BY position COLLATE "C" ${side === 'next' ? sql`ASC` : sql`DESC`} NULLS LAST
      LIMIT 1
    `);
    return result.rows[0]?.position ?? null;
  },

  async idsInOrder(db: DbExecutor, userId: string): Promise<string[]> {
    const result = await db.execute<{ media_id: string }>(sql`
      SELECT media_id FROM backlog_items WHERE user_id = ${userId}
      ORDER BY position COLLATE "C" ASC NULLS LAST, media_id
    `);
    return result.rows.map((row) => row.media_id);
  },

  /** Renumbers the whole backlog: `mediaIds[i]` gets `keys[i]`. */
  async setPositions(
    db: DbExecutor,
    userId: string,
    mediaIds: string[],
    keys: string[],
  ): Promise<void> {
    await db.execute(sql`
      UPDATE backlog_items b SET position = x.key
      FROM unnest(${sql.param(mediaIds)}::uuid[], ${sql.param(keys)}::text[]) AS x(media_id, key)
      WHERE b.user_id = ${userId} AND b.media_id = x.media_id
    `);
  },

  /** A user's backlog in the chosen order, keyset-paginated. Hidden (merged, adult) works drop out. */
  async page(
    db: DbExecutor,
    userId: string,
    options: {
      kind?: MediaKind;
      sort: BacklogSort;
      after: { key: string; id: string } | null;
      limit: number;
    },
  ): Promise<BacklogListRow[]> {
    const { kind, sort, after, limit } = options;
    const { key, type, descending } = SORTS[sort];
    const direction = descending ? sql`DESC NULLS LAST` : sql`ASC NULLS LAST`;
    const keyset = after
      ? sql`AND (${key}, b.media_id) ${descending ? sql`<` : sql`>`} (${after.key}::${type}, ${after.id}::uuid)`
      : sql``;
    const result = await db.execute<BacklogListRow>(sql`
      SELECT ${COLUMNS}, (${key})::text AS sort_key
      FROM backlog_items b
      JOIN media m ON m.id = b.media_id
      LEFT JOIN media_stats ms ON ms.media_id = b.media_id
      WHERE b.user_id = ${userId} AND m.merged_into_id IS NULL AND NOT m.is_adult
        ${kind ? sql`AND m.kind = ${kind}` : sql``}
        ${keyset}
      ORDER BY ${key} ${direction}, b.media_id ${direction}
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },
};
