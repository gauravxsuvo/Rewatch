import type { ListSort, ModerationState } from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { listReadableBy, listVisibleTo, SETTINGS_JOIN } from '../social/visibility-sql';

/** A list as a viewer sees it, joined with its owner. */
export type ListRow = {
  id: string;
  owner_id: string;
  slug: string;
  title: string;
  description: string | null;
  visibility: 'public' | 'unlisted' | 'private';
  /** Anything but `visible` only ever reaches the owner (`listReadableBy`). */
  moderation_state: ModerationState;
  is_ranked: boolean;
  cover_media_id: string | null;
  item_count: number;
  like_count: number;
  save_count: number;
  comment_count: number;
  version: number;
  liked_by_me: boolean;
  saved_by_me: boolean;
  /** UTC ISO 8601, microsecond precision. */
  created_at: string;
  /** When the list or its items last changed (UTC ISO 8601). */
  updated_at: string;
  username: string;
  display_name: string | null;
  avatar_key: string | null;
};

/** The viewer's own list, with the item holding the work they asked about. */
export type MyListRow = ListRow & { item_id: string | null; sort_at: string };

/** A list's owner-editable state, locked for a change. */
export type OwnList = {
  id: string;
  owner_id: string;
  version: number;
  item_count: number;
  cover_media_id: string | null;
  visibility: 'public' | 'unlisted' | 'private';
  moderation_state: ModerationState;
};

export type ItemRow = {
  id: string;
  /** 1-based place among the items the viewer can see. */
  rank: number;
  media_id: string | null;
  person_id: string | null;
  position: string;
  note: string | null;
  added_at: string;
};

export type ListCursor = { likes?: number; at: string; id: string };

/** Additions to look up: what `actorId` added to `listId` between `from` and `to` (ISO timestamps). */
export type AdditionRequest = {
  activityId: string;
  listId: string;
  actorId: string;
  from: string;
  to: string;
};

const ISO = (column: SQL) =>
  sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const UPDATED_AT = sql`coalesce(l.edited_at, l.created_at)`;

function selectLists(viewerId: string | null, extra?: SQL): SQL {
  return sql`
    SELECT l.id, l.owner_id, l.slug, l.title, l.description, l.visibility, l.moderation_state, l.is_ranked,
      l.cover_media_id, l.item_count, l.like_count, l.save_count, l.comment_count, l.version,
      ${
        viewerId
          ? sql`EXISTS (SELECT 1 FROM list_likes k WHERE k.list_id = l.id AND k.user_id = ${viewerId})`
          : sql`FALSE`
      } AS liked_by_me,
      ${
        viewerId
          ? sql`EXISTS (SELECT 1 FROM list_saves v WHERE v.list_id = l.id AND v.user_id = ${viewerId})`
          : sql`FALSE`
      } AS saved_by_me,
      ${ISO(sql`l.created_at`)} AS created_at, ${ISO(UPDATED_AT)} AS updated_at,
      u.username, p.display_name, p.avatar_key${extra ? sql`, ${extra}` : sql``}
    FROM lists l
    JOIN users u ON u.id = l.owner_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    ${SETTINGS_JOIN}`;
}

/** Works the viewer can see in a list: not merged away, not adult-flagged. */
const SHOWN_MEDIA = sql`m.merged_into_id IS NULL AND NOT m.is_adult`;

const ITEM_COLUMNS = sql`i.id, i.media_id, i.person_id, i.position, i.note, ${ISO(sql`i.created_at`)} AS added_at`;

export const listsRepository = {
  // ── Reads ──────────────────────────────────────────────────────────────────

  async find(db: DbExecutor, viewerId: string | null, id: string): Promise<ListRow | undefined> {
    const result = await db.execute<ListRow>(
      sql`${selectLists(viewerId)} WHERE l.id = ${id} AND ${listReadableBy(viewerId)}`,
    );
    return result.rows[0];
  },

  async findBySlug(
    db: DbExecutor,
    viewerId: string | null,
    username: string,
    slug: string,
  ): Promise<ListRow | undefined> {
    const result = await db.execute<ListRow>(sql`
      ${selectLists(viewerId)}
      WHERE u.username = ${username} AND l.slug = ${slug} AND ${listReadableBy(viewerId)}
    `);
    return result.rows[0];
  },

  /** Several lists at once, those the viewer may open (for pages that point at lists). */
  async findMany(db: DbExecutor, viewerId: string | null, ids: string[]): Promise<ListRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<ListRow>(sql`
      ${selectLists(viewerId)}
      WHERE l.id = ANY(${sql.param(ids)}::uuid[]) AND ${listVisibleTo(viewerId)}
    `);
    return result.rows;
  },

  /**
   * What each request's person added to the list between two moments and that
   * is still there and shown: how many, and the latest few (newest first).
   */
  async additions(
    db: DbExecutor,
    requests: AdditionRequest[],
    preview: number,
  ): Promise<{
    counts: Map<string, number>;
    items: Map<string, Array<{ media_id: string | null; person_id: string | null }>>;
  }> {
    if (requests.length === 0) return { counts: new Map(), items: new Map() };
    const windows = sql`unnest(
      ${sql.param(requests.map((r) => r.activityId))}::uuid[],
      ${sql.param(requests.map((r) => r.listId))}::uuid[],
      ${sql.param(requests.map((r) => r.actorId))}::uuid[],
      ${sql.param(requests.map((r) => r.from))}::timestamptz[],
      ${sql.param(requests.map((r) => r.to))}::timestamptz[]
    ) AS r(activity_id, list_id, actor_id, from_at, to_at)`;
    const inWindow = sql`i.list_id = r.list_id AND i.added_by = r.actor_id
      AND i.created_at BETWEEN r.from_at AND r.to_at
      AND (i.person_id IS NOT NULL OR EXISTS (
        SELECT 1 FROM media m WHERE m.id = i.media_id AND ${SHOWN_MEDIA}))`;
    const counted = await db.execute<{ activity_id: string; n: number }>(sql`
      SELECT r.activity_id, count(*)::int AS n
      FROM ${windows} JOIN list_items i ON ${inWindow}
      GROUP BY r.activity_id
    `);
    const latest = await db.execute<{
      activity_id: string;
      media_id: string | null;
      person_id: string | null;
    }>(sql`
      SELECT r.activity_id, x.media_id, x.person_id
      FROM ${windows}
      CROSS JOIN LATERAL (
        SELECT i.media_id, i.person_id FROM list_items i
        WHERE ${inWindow}
        ORDER BY i.created_at DESC, i.id DESC LIMIT ${preview}
      ) x
    `);
    const items = new Map<string, Array<{ media_id: string | null; person_id: string | null }>>();
    for (const row of latest.rows) {
      const bucket = items.get(row.activity_id) ?? [];
      bucket.push({ media_id: row.media_id, person_id: row.person_id });
      items.set(row.activity_id, bucket);
    }
    return { counts: new Map(counted.rows.map((row) => [row.activity_id, row.n])), items };
  },

  /** The list's id and owner if the viewer may open it (used before liking and commenting). */
  async visibleStub(
    db: DbExecutor,
    viewerId: string | null,
    id: string,
  ): Promise<{ id: string; owner_id: string } | undefined> {
    const result = await db.execute<{ id: string; owner_id: string }>(sql`
      SELECT l.id, l.owner_id FROM lists l
      JOIN users u ON u.id = l.owner_id
      ${SETTINGS_JOIN}
      WHERE l.id = ${id} AND ${listVisibleTo(viewerId)}
    `);
    return result.rows[0];
  },

  /**
   * An owner's lists for a profile: the owner sees all of theirs, anyone else
   * only the public ones their profile access lets them in to.
   */
  async pageForOwner(
    db: DbExecutor,
    viewerId: string | null,
    ownerId: string,
    options: { sort: ListSort; after: ListCursor | null; limit: number },
  ): Promise<ListRow[]> {
    const { sort, after, limit } = options;
    const popular = sort === 'popular';
    const keyset = after
      ? popular
        ? sql`AND (l.like_count, l.created_at, l.id) < (${after.likes}::int, ${after.at}::timestamptz, ${after.id}::uuid)`
        : sql`AND (l.created_at, l.id) < (${after.at}::timestamptz, ${after.id}::uuid)`
      : sql``;
    const result = await db.execute<ListRow>(sql`
      ${selectLists(viewerId)}
      WHERE l.owner_id = ${ownerId}
        AND ${viewerId === ownerId ? listReadableBy(viewerId) : listVisibleTo(viewerId)}
        ${viewerId === ownerId ? sql`` : sql`AND l.visibility = 'public'`}
        ${keyset}
      ORDER BY ${popular ? sql`l.like_count DESC, ` : sql``}l.created_at DESC, l.id DESC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** Public lists that contain a work. */
  async pageForMedia(
    db: DbExecutor,
    viewerId: string | null,
    mediaId: string,
    options: { sort: ListSort; after: ListCursor | null; limit: number },
  ): Promise<ListRow[]> {
    const { sort, after, limit } = options;
    const popular = sort === 'popular';
    const keyset = after
      ? popular
        ? sql`AND (l.like_count, l.created_at, l.id) < (${after.likes}::int, ${after.at}::timestamptz, ${after.id}::uuid)`
        : sql`AND (l.created_at, l.id) < (${after.at}::timestamptz, ${after.id}::uuid)`
      : sql``;
    const result = await db.execute<ListRow>(sql`
      ${selectLists(viewerId)}
      WHERE l.visibility = 'public' AND ${listVisibleTo(viewerId)}
        AND EXISTS (SELECT 1 FROM list_items i WHERE i.list_id = l.id AND i.media_id = ${mediaId})
        ${keyset}
      ORDER BY ${popular ? sql`l.like_count DESC, ` : sql``}l.created_at DESC, l.id DESC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** Lists the viewer saved, most recently saved first, as far as they can still open them. */
  async pageSaved(
    db: DbExecutor,
    viewerId: string,
    options: { after: { at: string; id: string } | null; limit: number },
  ): Promise<Array<ListRow & { saved_at: string }>> {
    const { after, limit } = options;
    const result = await db.execute<ListRow & { saved_at: string }>(sql`
      SELECT x.*, ${ISO(sql`sv.created_at`)} AS saved_at
      FROM list_saves sv
      JOIN LATERAL (${selectLists(viewerId)} WHERE l.id = sv.list_id AND ${listVisibleTo(viewerId)}) x ON TRUE
      WHERE sv.user_id = ${viewerId}
        ${after ? sql`AND (sv.created_at, sv.list_id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY sv.created_at DESC, sv.list_id DESC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /**
   * The viewer's own lists, most recently changed first, each with the item
   * that holds `mediaId` (what an "add to list" picker needs).
   */
  async pageMine(
    db: DbExecutor,
    viewerId: string,
    options: { mediaId: string | null; after: { at: string; id: string } | null; limit: number },
  ): Promise<MyListRow[]> {
    const { mediaId, after, limit } = options;
    const heldBy = mediaId
      ? sql`(SELECT i.id FROM list_items i WHERE i.list_id = l.id AND i.media_id = ${mediaId})`
      : sql`NULL::uuid`;
    const result = await db.execute<MyListRow>(sql`
      SELECT * FROM (
        ${selectLists(viewerId, sql`${ISO(UPDATED_AT)} AS sort_at, ${heldBy} AS item_id`)}
        WHERE l.owner_id = ${viewerId} AND l.moderation_state = 'visible'
      ) mine
      ${after ? sql`WHERE (mine.sort_at::timestamptz, mine.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY mine.sort_at::timestamptz DESC, mine.id DESC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** Up to `size` works of each list for its card, the cover first. */
  async previews(db: DbExecutor, listIds: string[], size: number): Promise<Map<string, string[]>> {
    const previews = new Map<string, string[]>();
    if (listIds.length === 0) return previews;
    const result = await db.execute<{ list_id: string; media_id: string }>(sql`
      SELECT x.list_id, x.media_id FROM lists l
      CROSS JOIN LATERAL (
        SELECT i.list_id, i.media_id, row_number() OVER (
          ORDER BY (i.media_id = l.cover_media_id) DESC NULLS LAST, i.position, i.id) AS n
        FROM list_items i JOIN media m ON m.id = i.media_id
        WHERE i.list_id = l.id AND ${SHOWN_MEDIA}
      ) x
      WHERE l.id = ANY(${sql.param(listIds)}::uuid[]) AND x.n <= ${size}
      ORDER BY x.list_id, x.n
    `);
    for (const row of result.rows) {
      const ids = previews.get(row.list_id) ?? [];
      ids.push(row.media_id);
      previews.set(row.list_id, ids);
    }
    return previews;
  },

  /** Items in the owner's order, keyset-paginated; merged-away and adult works drop out. */
  async pageItems(
    db: DbExecutor,
    listId: string,
    options: { after: { position: string; id: string } | null; limit: number },
  ): Promise<ItemRow[]> {
    const { after, limit } = options;
    const result = await db.execute<ItemRow>(sql`
      SELECT * FROM (
        SELECT ${ITEM_COLUMNS},
          (row_number() OVER (ORDER BY i.position, i.id))::int AS rank
        FROM list_items i
        LEFT JOIN media m ON m.id = i.media_id
        LEFT JOIN people pe ON pe.id = i.person_id
        WHERE i.list_id = ${listId}
          AND (i.media_id IS NULL OR (${SHOWN_MEDIA}))
          AND (i.person_id IS NULL OR pe.merged_into_id IS NULL)
      ) i
      ${after ? sql`WHERE (i.position, i.id) > (${after.position}::text COLLATE "C", ${after.id}::uuid)` : sql``}
      ORDER BY i.position, i.id
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** One item with its place among the visible items. */
  async itemRow(db: DbExecutor, listId: string, itemId: string): Promise<ItemRow | undefined> {
    const result = await db.execute<ItemRow>(sql`
      SELECT * FROM (
        SELECT ${ITEM_COLUMNS},
          (row_number() OVER (ORDER BY i.position, i.id))::int AS rank
        FROM list_items i
        LEFT JOIN media m ON m.id = i.media_id
        LEFT JOIN people pe ON pe.id = i.person_id
        WHERE i.list_id = ${listId}
          AND (i.media_id IS NULL OR (${SHOWN_MEDIA}))
          AND (i.person_id IS NULL OR pe.merged_into_id IS NULL)
      ) i WHERE i.id = ${itemId}
    `);
    return result.rows[0];
  },

  // ── Writes: lists ──────────────────────────────────────────────────────────

  /** Serialises one person's list creation, so the cap on how many they have is exact. */
  async lockOwner(db: DbExecutor, ownerId: string): Promise<void> {
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`lists:${ownerId}`}, 0))`);
  },

  async countOwned(db: DbExecutor, ownerId: string): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM lists WHERE owner_id = ${ownerId}
    `);
    return result.rows[0]!.n;
  },

  /** Slugs the owner already has that start with `base` (to pick a free one). */
  async slugsStartingWith(db: DbExecutor, ownerId: string, base: string): Promise<Set<string>> {
    const result = await db.execute<{ slug: string }>(sql`
      SELECT slug FROM lists
      WHERE owner_id = ${ownerId} AND (slug = ${base} OR left(slug, ${base.length + 1}) = ${`${base}-`})
    `);
    return new Set(result.rows.map((row) => row.slug));
  },

  async insert(
    db: DbExecutor,
    list: {
      ownerId: string;
      slug: string;
      title: string;
      description: string | null;
      visibility: string;
      isRanked: boolean;
    },
  ): Promise<string> {
    const result = await db.execute<{ id: string }>(sql`
      INSERT INTO lists (owner_id, slug, title, description, visibility, is_ranked)
      VALUES (${list.ownerId}, ${list.slug}, ${list.title}, ${list.description},
              ${list.visibility}, ${list.isRanked})
      RETURNING id
    `);
    return result.rows[0]!.id;
  },

  /**
   * The owner's list, locked: every change to a list and its items starts here
   * (it orders them). Whatever its moderation state: the service refuses edits
   * to a moderated list (only deleting it is allowed).
   */
  async lockOwn(db: DbExecutor, ownerId: string, id: string): Promise<OwnList | undefined> {
    const result = await db.execute<OwnList>(sql`
      SELECT id, owner_id, version, item_count, cover_media_id, visibility, moderation_state FROM lists
      WHERE id = ${id} AND owner_id = ${ownerId}
      FOR UPDATE
    `);
    return result.rows[0];
  },

  /** `undefined` leaves a field alone; `null` clears the description and the cover. */
  async update(
    db: DbExecutor,
    id: string,
    changes: {
      title?: string;
      description?: string | null;
      visibility?: string;
      isRanked?: boolean;
      coverMediaId?: string | null;
    },
  ): Promise<void> {
    await db.execute(sql`
      UPDATE lists SET
        title = CASE WHEN ${changes.title !== undefined} THEN ${changes.title ?? ''}::text ELSE title END,
        description = CASE WHEN ${changes.description !== undefined} THEN ${changes.description ?? null}::text ELSE description END,
        visibility = CASE WHEN ${changes.visibility !== undefined} THEN ${changes.visibility ?? ''}::text ELSE visibility END,
        is_ranked = CASE WHEN ${changes.isRanked !== undefined} THEN ${changes.isRanked ?? false}::boolean ELSE is_ranked END,
        cover_media_id = CASE WHEN ${changes.coverMediaId !== undefined} THEN ${changes.coverMediaId ?? null}::uuid ELSE cover_media_id END,
        version = version + 1, edited_at = now()
      WHERE id = ${id}
    `);
  },

  /** Records a change to the list's items: a new version, and the item count moved by `delta`. */
  async touch(
    db: DbExecutor,
    id: string,
    delta: number,
  ): Promise<{ version: number; item_count: number }> {
    const result = await db.execute<{ version: number; item_count: number }>(sql`
      UPDATE lists SET version = version + 1, edited_at = now(),
        item_count = greatest(item_count + ${delta}, 0)
      WHERE id = ${id} RETURNING version, item_count
    `);
    return result.rows[0]!;
  },

  async clearCover(db: DbExecutor, id: string, mediaId: string): Promise<void> {
    await db.execute(sql`
      UPDATE lists SET cover_media_id = NULL WHERE id = ${id} AND cover_media_id = ${mediaId}
    `);
  },

  /** Items, likes, saves and comments go with it. */
  async delete(db: DbExecutor, id: string): Promise<void> {
    await db.execute(sql`DELETE FROM lists WHERE id = ${id}`);
  },

  // ── Writes: items ──────────────────────────────────────────────────────────

  async findItem(
    db: DbExecutor,
    listId: string,
    itemId: string,
  ): Promise<
    { id: string; media_id: string | null; person_id: string | null; position: string } | undefined
  > {
    const result = await db.execute<{
      id: string;
      media_id: string | null;
      person_id: string | null;
      position: string;
    }>(sql`
      SELECT id, media_id, person_id, position FROM list_items
      WHERE list_id = ${listId} AND id = ${itemId}
    `);
    return result.rows[0];
  },

  async findItemOf(
    db: DbExecutor,
    listId: string,
    subject: { mediaId?: string; personId?: string },
  ): Promise<string | undefined> {
    const result = await db.execute<{ id: string }>(sql`
      SELECT id FROM list_items
      WHERE list_id = ${listId} AND ${
        subject.mediaId ? sql`media_id = ${subject.mediaId}` : sql`person_id = ${subject.personId}`
      }
    `);
    return result.rows[0]?.id;
  },

  async insertItem(
    db: DbExecutor,
    item: {
      listId: string;
      mediaId: string | null;
      personId: string | null;
      position: string;
      note: string | null;
      addedBy: string;
    },
  ): Promise<string> {
    const result = await db.execute<{ id: string }>(sql`
      INSERT INTO list_items (list_id, media_id, person_id, position, note, added_by)
      VALUES (${item.listId}, ${item.mediaId}, ${item.personId}, ${item.position},
              ${item.note}::text, ${item.addedBy})
      RETURNING id
    `);
    return result.rows[0]!.id;
  },

  /** `undefined` leaves a field alone; `null` clears the note. */
  async updateItem(
    db: DbExecutor,
    itemId: string,
    changes: { position?: string; note?: string | null },
  ): Promise<void> {
    await db.execute(sql`
      UPDATE list_items SET
        position = CASE WHEN ${changes.position !== undefined} THEN ${changes.position ?? ''}::text ELSE position END,
        note = CASE WHEN ${changes.note !== undefined} THEN ${changes.note ?? null}::text ELSE note END
      WHERE id = ${itemId}
    `);
  },

  async deleteItem(
    db: DbExecutor,
    listId: string,
    itemId: string,
  ): Promise<{ media_id: string | null } | undefined> {
    const result = await db.execute<{ media_id: string | null }>(sql`
      DELETE FROM list_items WHERE list_id = ${listId} AND id = ${itemId} RETURNING media_id
    `);
    return result.rows[0];
  },

  /** Is this work one of the list's items? (A cover must be.) */
  async hasMedia(db: DbExecutor, listId: string, mediaId: string): Promise<boolean> {
    const result = await db.execute(sql`
      SELECT 1 FROM list_items WHERE list_id = ${listId} AND media_id = ${mediaId}
    `);
    return result.rows.length > 0;
  },

  // ── Item order (the shared placement logic's view of a list) ───────────────

  async edgeKey(
    db: DbExecutor,
    listId: string,
    edge: 'first' | 'last',
    exclude?: string,
  ): Promise<string | null> {
    const result = await db.execute<{ position: string }>(sql`
      SELECT position FROM list_items
      WHERE list_id = ${listId} ${exclude ? sql`AND id <> ${exclude}` : sql``}
      ORDER BY position ${edge === 'first' ? sql`ASC` : sql`DESC`}
      LIMIT 1
    `);
    return result.rows[0]?.position ?? null;
  },

  async neighbourKey(
    db: DbExecutor,
    listId: string,
    key: string,
    side: 'next' | 'previous',
    exclude: string | undefined,
  ): Promise<string | null> {
    const result = await db.execute<{ position: string }>(sql`
      SELECT position FROM list_items
      WHERE list_id = ${listId} ${exclude ? sql`AND id <> ${exclude}` : sql``}
        AND position ${side === 'next' ? sql`>` : sql`<`} ${key}::text COLLATE "C"
      ORDER BY position ${side === 'next' ? sql`ASC` : sql`DESC`}
      LIMIT 1
    `);
    return result.rows[0]?.position ?? null;
  },

  async idsInOrder(db: DbExecutor, listId: string): Promise<string[]> {
    const result = await db.execute<{ id: string }>(sql`
      SELECT id FROM list_items WHERE list_id = ${listId} ORDER BY position, id
    `);
    return result.rows.map((row) => row.id);
  },

  /** Renumbers the whole list: `ids[i]` gets `keys[i]`. */
  async setPositions(db: DbExecutor, listId: string, ids: string[], keys: string[]): Promise<void> {
    await db.execute(sql`
      UPDATE list_items i SET position = x.key
      FROM unnest(${sql.param(ids)}::uuid[], ${sql.param(keys)}::text[]) AS x(id, key)
      WHERE i.list_id = ${listId} AND i.id = x.id
    `);
  },

  // ── Likes and saves ────────────────────────────────────────────────────────

  async addLike(
    db: DbExecutor,
    listId: string,
    userId: string,
  ): Promise<{ likeCount: number; added: boolean }> {
    const inserted = await db.execute(sql`
      INSERT INTO list_likes (list_id, user_id) VALUES (${listId}, ${userId}) ON CONFLICT DO NOTHING
    `);
    const added = (inserted.rowCount ?? 0) > 0;
    const result = await db.execute<{ like_count: number }>(sql`
      UPDATE lists SET like_count = greatest(like_count + ${added ? 1 : 0}, 0)
      WHERE id = ${listId} RETURNING like_count
    `);
    return { likeCount: result.rows[0]!.like_count, added };
  },

  async removeLike(
    db: DbExecutor,
    listId: string,
    userId: string,
  ): Promise<{ likeCount: number } | undefined> {
    const deleted = await db.execute(sql`
      DELETE FROM list_likes WHERE list_id = ${listId} AND user_id = ${userId}
    `);
    const removed = (deleted.rowCount ?? 0) > 0;
    const result = await db.execute<{ like_count: number }>(sql`
      UPDATE lists SET like_count = greatest(like_count - ${removed ? 1 : 0}, 0)
      WHERE id = ${listId} RETURNING like_count
    `);
    const row = result.rows[0];
    return row ? { likeCount: row.like_count } : undefined;
  },

  async addSave(
    db: DbExecutor,
    listId: string,
    userId: string,
  ): Promise<{ saveCount: number; added: boolean }> {
    const inserted = await db.execute(sql`
      INSERT INTO list_saves (list_id, user_id) VALUES (${listId}, ${userId}) ON CONFLICT DO NOTHING
    `);
    const added = (inserted.rowCount ?? 0) > 0;
    const result = await db.execute<{ save_count: number }>(sql`
      UPDATE lists SET save_count = greatest(save_count + ${added ? 1 : 0}, 0)
      WHERE id = ${listId} RETURNING save_count
    `);
    return { saveCount: result.rows[0]!.save_count, added };
  },

  async removeSave(
    db: DbExecutor,
    listId: string,
    userId: string,
  ): Promise<{ saveCount: number } | undefined> {
    const deleted = await db.execute(sql`
      DELETE FROM list_saves WHERE list_id = ${listId} AND user_id = ${userId}
    `);
    const removed = (deleted.rowCount ?? 0) > 0;
    const result = await db.execute<{ save_count: number }>(sql`
      UPDATE lists SET save_count = greatest(save_count - ${removed ? 1 : 0}, 0)
      WHERE id = ${listId} RETURNING save_count
    `);
    const row = result.rows[0];
    return row ? { saveCount: row.save_count } : undefined;
  },

  // ── Maintenance ────────────────────────────────────────────────────────────

  /** Recomputes item / like / save / comment counters from the rows; returns how many were repaired. */
  async reconcile(db: DbExecutor): Promise<number> {
    const counters: Array<[string, SQL]> = [
      [
        'item_count',
        sql`SELECT list_id AS id, count(*)::int AS n FROM list_items GROUP BY list_id`,
      ],
      [
        'like_count',
        sql`SELECT list_id AS id, count(*)::int AS n FROM list_likes GROUP BY list_id`,
      ],
      [
        'save_count',
        sql`SELECT list_id AS id, count(*)::int AS n FROM list_saves GROUP BY list_id`,
      ],
      [
        'comment_count',
        sql`SELECT list_id AS id, count(*)::int AS n FROM comments
            WHERE list_id IS NOT NULL AND deleted_at IS NULL AND moderation_state = 'visible'
            GROUP BY list_id`,
      ],
    ];
    let repaired = 0;
    for (const [column, source] of counters) {
      const result = await db.execute(sql`
        UPDATE lists l SET ${sql.raw(column)} = coalesce(x.n, 0)
        FROM lists l2 LEFT JOIN (${source}) x ON x.id = l2.id
        WHERE l.id = l2.id AND l.${sql.raw(column)} <> coalesce(x.n, 0)
      `);
      repaired += result.rowCount ?? 0;
    }
    return repaired;
  },

  /**
   * Before accounts are erased: takes their likes, saves and comments out of
   * other people's lists' counters (their own lists go with them).
   */
  async releaseUsers(db: DbExecutor, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    const ids = sql.param(userIds);
    await db.execute(sql`
      UPDATE lists l SET like_count = greatest(l.like_count - x.n, 0)
      FROM (SELECT list_id, count(*)::int AS n FROM list_likes
            WHERE user_id = ANY(${ids}::uuid[]) GROUP BY list_id) x
      WHERE l.id = x.list_id
    `);
    await db.execute(sql`
      UPDATE lists l SET save_count = greatest(l.save_count - x.n, 0)
      FROM (SELECT list_id, count(*)::int AS n FROM list_saves
            WHERE user_id = ANY(${ids}::uuid[]) GROUP BY list_id) x
      WHERE l.id = x.list_id
    `);
    await db.execute(sql`
      UPDATE lists l SET comment_count = greatest(l.comment_count - x.n, 0)
      FROM (SELECT list_id, count(*)::int AS n FROM comments
            WHERE author_id = ANY(${ids}::uuid[]) AND list_id IS NOT NULL AND deleted_at IS NULL
              AND moderation_state = 'visible'
            GROUP BY list_id) x
      WHERE l.id = x.list_id
    `);
  },
};
