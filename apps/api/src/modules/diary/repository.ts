import type { DiarySource, MediaKind } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';

export type DiaryRow = {
  id: string;
  user_id: string;
  media_id: string;
  consumed_on: string;
  is_repeat: boolean;
  rating: number | null;
  liked: boolean;
  note: string | null;
  source: DiarySource;
  /** The live review linked to this entry. */
  review_id: string | null;
  /** UTC ISO 8601, microsecond precision. */
  created_at: string;
};

const COLUMNS = sql`
  d.id, d.user_id, d.media_id, d.consumed_on::text AS consumed_on, d.is_repeat, d.rating,
  d.liked, d.note, d.source,
  (SELECT r.id FROM reviews r WHERE r.diary_entry_id = d.id AND r.deleted_at IS NULL
     AND r.moderation_state = 'visible') AS review_id,
  to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at`;

export const diaryRepository = {
  async insert(
    db: DbExecutor,
    entry: {
      userId: string;
      mediaId: string;
      consumedOn: string;
      isRepeat: boolean;
      rating: number | null;
      liked: boolean;
      note: string | null;
      /** Where it came from: typed in (the default) or brought in from another service. */
      source?: DiarySource;
    },
  ): Promise<DiaryRow> {
    const result = await db.execute<DiaryRow>(sql`
      INSERT INTO diary_entries AS d
        (user_id, media_id, consumed_on, is_repeat, rating, liked, note, source)
      VALUES (${entry.userId}, ${entry.mediaId}, ${entry.consumedOn}::date, ${entry.isRepeat},
        ${entry.rating}::smallint, ${entry.liked}, ${entry.note}::text,
        ${entry.source ?? 'manual'})
      RETURNING ${COLUMNS}
    `);
    return result.rows[0]!;
  },

  /** Whether the person has an entry for this work on this day (an import does not log it twice). */
  async existsOn(db: DbExecutor, userId: string, mediaId: string, day: string): Promise<boolean> {
    const result = await db.execute(sql`
      SELECT 1 FROM diary_entries
      WHERE user_id = ${userId} AND media_id = ${mediaId} AND consumed_on = ${day}::date LIMIT 1
    `);
    return (result.rowCount ?? 0) > 0;
  },

  async findMany(db: DbExecutor, ids: string[]): Promise<DiaryRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<DiaryRow>(sql`
      SELECT ${COLUMNS} FROM diary_entries d WHERE d.id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  async find(db: DbExecutor, id: string): Promise<DiaryRow | undefined> {
    const result = await db.execute<DiaryRow>(sql`
      SELECT ${COLUMNS} FROM diary_entries d WHERE d.id = ${id}
    `);
    return result.rows[0];
  },

  /** Applies the given fields (`undefined` = leave alone; `null` clears rating / note). */
  async update(
    db: DbExecutor,
    id: string,
    changes: {
      consumedOn?: string;
      isRepeat?: boolean;
      rating?: number | null;
      liked?: boolean;
      note?: string | null;
    },
  ): Promise<DiaryRow> {
    const result = await db.execute<DiaryRow>(sql`
      UPDATE diary_entries d SET
        consumed_on = CASE WHEN ${changes.consumedOn !== undefined} THEN ${changes.consumedOn ?? null}::date ELSE d.consumed_on END,
        is_repeat = CASE WHEN ${changes.isRepeat !== undefined} THEN ${changes.isRepeat ?? false} ELSE d.is_repeat END,
        rating = CASE WHEN ${changes.rating !== undefined} THEN ${changes.rating ?? null}::smallint ELSE d.rating END,
        liked = CASE WHEN ${changes.liked !== undefined} THEN ${changes.liked ?? false} ELSE d.liked END,
        note = CASE WHEN ${changes.note !== undefined} THEN ${changes.note ?? null}::text ELSE d.note END
      WHERE d.id = ${id}
      RETURNING ${COLUMNS}
    `);
    return result.rows[0]!;
  },

  async delete(db: DbExecutor, id: string): Promise<void> {
    await db.execute(sql`DELETE FROM diary_entries WHERE id = ${id}`);
  },

  /** One user's entries, newest first, keyset-paginated. Hidden (merged, adult) works drop out. */
  async page(
    db: DbExecutor,
    userId: string,
    options: {
      kind?: MediaKind;
      year?: number;
      after: { on: string; id: string } | null;
      limit: number;
    },
  ): Promise<DiaryRow[]> {
    const { kind, year, after, limit } = options;
    const result = await db.execute<DiaryRow>(sql`
      SELECT ${COLUMNS}
      FROM diary_entries d JOIN media m ON m.id = d.media_id
      WHERE d.user_id = ${userId} AND m.merged_into_id IS NULL AND NOT m.is_adult
        ${kind ? sql`AND m.kind = ${kind}` : sql``}
        ${year ? sql`AND d.consumed_on >= make_date(${year}, 1, 1) AND d.consumed_on < make_date(${year + 1}, 1, 1)` : sql``}
        ${after ? sql`AND (d.consumed_on, d.id) < (${after.on}::date, ${after.id}::uuid)` : sql``}
      ORDER BY d.consumed_on DESC NULLS LAST, d.id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },
};
