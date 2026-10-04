import type {
  AccountStatus,
  EntityState,
  ModerationAction,
  ModerationState,
  ReportEntityType,
  ReportReason,
  UserRole,
} from '@rewatch/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { fold, likePrefix } from '../search/query';

const ISO = (column: SQL | string) =>
  sql`to_char(${typeof column === 'string' ? sql.raw(column) : column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** A review, comment, list, discussion or profile as moderators read it (no visibility rules apply). */
export type EntityRow = {
  type: ReportEntityType;
  id: string;
  owner_id: string | null;
  state: ModerationState;
  deleted: boolean;
  label: string;
  path: string | null;
  body: string | null;
  details: Record<string, string | number | boolean | null>;
  /** UTC ISO 8601. */
  created_at: string;
  /** Reviews: the work (its review count moves with the state). */
  media_id: string | null;
  /** Comments: what the thread hangs under (the comment count moves with the state). */
  review_id: string | null;
  list_id: string | null;
  discussion_id: string | null;
};

/** One of the five things, as the columns of `EntityRow`; `lockAlias` is the table to lock. */
function entityQuery(type: ReportEntityType): { select: SQL; lockAlias: string } {
  switch (type) {
    case 'review':
      return {
        lockAlias: 'r',
        select: sql`
          SELECT 'review'::text AS type, r.id, r.user_id AS owner_id, r.moderation_state AS state,
            (r.deleted_at IS NOT NULL) AS deleted,
            'Review of ' || m.title AS label,
            '/@' || u.username || '/review/' || r.id AS path,
            CASE WHEN r.deleted_at IS NULL THEN r.body END AS body,
            jsonb_build_object('work', m.title, 'kind', m.kind, 'rating', r.rating,
              'spoilers', r.contains_spoilers, 'likes', r.like_count, 'comments', r.comment_count) AS details,
            ${ISO('r.published_at')} AS created_at,
            r.media_id, NULL::uuid AS review_id, NULL::uuid AS list_id, NULL::uuid AS discussion_id
          FROM reviews r JOIN users u ON u.id = r.user_id JOIN media m ON m.id = r.media_id`,
      };
    case 'comment':
      return {
        lockAlias: 'c',
        select: sql`
          SELECT 'comment'::text AS type, c.id, c.author_id AS owner_id, c.moderation_state AS state,
            (c.deleted_at IS NOT NULL) AS deleted,
            CASE WHEN c.review_id IS NOT NULL THEN 'Comment on a review of ' || m.title
                 WHEN c.discussion_id IS NOT NULL THEN 'Reply in the discussion “' || dd.title || '”'
                 ELSE 'Comment on the list “' || l.title || '”' END AS label,
            CASE WHEN c.review_id IS NOT NULL
                 THEN '/@' || ru.username || '/review/' || r.id || '#comment-' || c.id
                 WHEN c.discussion_id IS NOT NULL
                 THEN '/discussions/' || dd.id || '#comment-' || c.id
                 ELSE '/@' || lo.username || '/lists/' || l.slug || '#comment-' || c.id END AS path,
            CASE WHEN c.deleted_at IS NULL THEN c.body END AS body,
            jsonb_build_object('on', CASE WHEN c.review_id IS NOT NULL THEN 'review'
                                          WHEN c.discussion_id IS NOT NULL THEN 'discussion' ELSE 'list' END,
              'reply', c.parent_id IS NOT NULL, 'likes', c.like_count) AS details,
            ${ISO('c.created_at')} AS created_at,
            NULL::uuid AS media_id, c.review_id, c.list_id, c.discussion_id
          FROM comments c
          LEFT JOIN reviews r ON r.id = c.review_id
          LEFT JOIN users ru ON ru.id = r.user_id
          LEFT JOIN media m ON m.id = r.media_id
          LEFT JOIN lists l ON l.id = c.list_id
          LEFT JOIN users lo ON lo.id = l.owner_id
          LEFT JOIN discussions dd ON dd.id = c.discussion_id`,
      };
    case 'discussion':
      return {
        lockAlias: 'd',
        select: sql`
          SELECT 'discussion'::text AS type, d.id, d.author_id AS owner_id, d.moderation_state AS state,
            (d.deleted_at IS NOT NULL) AS deleted,
            'Discussion “' || d.title || '”' AS label,
            '/discussions/' || d.id AS path,
            CASE WHEN d.deleted_at IS NULL
                 THEN d.title || CASE WHEN d.body <> '' THEN E'\n\n' || d.body ELSE '' END END AS body,
            jsonb_build_object('title', d.title, 'about', coalesce(m.title, pe.name),
              'kind', coalesce(m.kind, 'person'), 'spoilers', d.contains_spoilers,
              'votes', d.vote_count, 'replies', d.reply_count,
              'pinned', d.pinned_at IS NOT NULL, 'locked', d.locked_at IS NOT NULL) AS details,
            ${ISO('d.created_at')} AS created_at,
            NULL::uuid AS media_id, NULL::uuid AS review_id, NULL::uuid AS list_id, NULL::uuid AS discussion_id
          FROM discussions d
          LEFT JOIN media m ON m.id = d.media_id
          LEFT JOIN people pe ON pe.id = d.person_id`,
      };
    case 'list':
      return {
        lockAlias: 'l',
        select: sql`
          SELECT 'list'::text AS type, l.id, l.owner_id, l.moderation_state AS state,
            FALSE AS deleted,
            'List “' || l.title || '”' AS label,
            '/@' || u.username || '/lists/' || l.slug AS path,
            l.description AS body,
            jsonb_build_object('title', l.title, 'visibility', l.visibility, 'items', l.item_count,
              'likes', l.like_count, 'saves', l.save_count, 'comments', l.comment_count) AS details,
            ${ISO('l.created_at')} AS created_at,
            NULL::uuid AS media_id, NULL::uuid AS review_id, NULL::uuid AS list_id, NULL::uuid AS discussion_id
          FROM lists l JOIN users u ON u.id = l.owner_id`,
      };
    case 'user':
      return {
        lockAlias: 'u',
        select: sql`
          SELECT 'user'::text AS type, u.id, u.id AS owner_id, 'visible'::text AS state,
            FALSE AS deleted,
            '@' || u.username AS label,
            '/@' || u.username AS path,
            p.bio AS body,
            jsonb_build_object('displayName', p.display_name, 'pronouns', p.pronouns,
              'location', p.location, 'website', p.website_url,
              'avatar', p.avatar_key IS NOT NULL, 'banner', p.banner_key IS NOT NULL,
              'status', u.status) AS details,
            ${ISO('u.created_at')} AS created_at,
            NULL::uuid AS media_id, NULL::uuid AS review_id, NULL::uuid AS list_id, NULL::uuid AS discussion_id
          FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id`,
      };
  }
}

/** The idcolumn of the entity query's main table. */
const idColumn = (type: ReportEntityType): SQL => sql.raw(`${entityQuery(type).lockAlias}.id`);

/** A person as moderators see them: any account, whatever its status. */
export type AdminUserRow = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_key: string | null;
  role: UserRole;
  status: AccountStatus;
  suspended_until: string | null;
};

const ADMIN_USER_COLUMNS = sql`u.id, u.username, p.display_name, p.avatar_key, u.role, u.status,
  CASE WHEN u.suspended_until IS NULL THEN NULL ELSE ${ISO('u.suspended_until')} END AS suspended_until`;

export type ActionRow = {
  id: string;
  action: ModerationAction;
  entity_type: ReportEntityType;
  entity_id: string;
  moderator_id: string | null;
  target_user_id: string | null;
  category: ReportReason | null;
  message: string | null;
  note: string | null;
  expires_at: string | null;
  subject: { label: string; path: string | null };
  created_at: string;
};

const ACTION_COLUMNS = sql`a.id, a.action, a.entity_type, a.entity_id, a.moderator_id, a.target_user_id,
  a.category, a.message, a.note,
  CASE WHEN a.expires_at IS NULL THEN NULL ELSE ${ISO('a.expires_at')} END AS expires_at,
  a.subject, ${ISO('a.created_at')} AS created_at`;

export type CaseRow = {
  entity_type: ReportEntityType;
  entity_id: string;
  report_count: number;
  first_at: string;
  last_at: string;
  owner_id: string | null;
  label: string | null;
  excerpt: string | null;
};

export type ReportRow = {
  id: string;
  reporter_id: string | null;
  reason: ReportReason;
  details: string | null;
  snapshot: Record<string, unknown>;
  status: 'open' | 'actioned' | 'dismissed';
  created_at: string;
  resolved_at: string | null;
  action_id: string | null;
};

export type NoticeRow = {
  entity_id: string;
  category: ReportReason | null;
  message: string | null;
  at: string;
};

export type Cursor3 = { at: string; type: string; id: string };

export const moderationRepository = {
  // ── Things, as moderators read them ─────────────────────────────────────────

  /** The thing, whatever its state; `lock` takes its row for a change (so decisions and edits serialise). */
  async entity(
    db: DbExecutor,
    type: ReportEntityType,
    id: string,
    options: { lock?: boolean } = {},
  ): Promise<EntityRow | undefined> {
    const { select, lockAlias } = entityQuery(type);
    const result = await db.execute<EntityRow>(sql`
      ${select} WHERE ${idColumn(type)} = ${id}::uuid
      ${options.lock ? sql.raw(`FOR UPDATE OF ${lockAlias}`) : sql``}
    `);
    return result.rows[0];
  },

  /** Where each thing stands now, keyed `type:id` (missing: it no longer exists). */
  async entityStates(
    db: DbExecutor,
    refs: Array<{ type: ReportEntityType; id: string }>,
  ): Promise<Map<string, EntityState>> {
    const states = new Map<string, EntityState>();
    const idsOf = (type: ReportEntityType) => [
      ...new Set(refs.filter((ref) => ref.type === type).map((ref) => ref.id)),
    ];
    const fill = (type: ReportEntityType, rows: Array<{ id: string; state: EntityState }>) => {
      for (const row of rows) states.set(`${type}:${row.id}`, row.state);
    };
    const reviews = idsOf('review');
    if (reviews.length > 0) {
      const result = await db.execute<{ id: string; state: EntityState }>(sql`
        SELECT id, CASE WHEN deleted_at IS NOT NULL THEN 'deleted' ELSE moderation_state END AS state
        FROM reviews WHERE id = ANY(${sql.param(reviews)}::uuid[])`);
      fill('review', result.rows);
    }
    const comments = idsOf('comment');
    if (comments.length > 0) {
      const result = await db.execute<{ id: string; state: EntityState }>(sql`
        SELECT id, CASE WHEN deleted_at IS NOT NULL THEN 'deleted' ELSE moderation_state END AS state
        FROM comments WHERE id = ANY(${sql.param(comments)}::uuid[])`);
      fill('comment', result.rows);
    }
    const discussions = idsOf('discussion');
    if (discussions.length > 0) {
      const result = await db.execute<{ id: string; state: EntityState }>(sql`
        SELECT id, CASE WHEN deleted_at IS NOT NULL THEN 'deleted' ELSE moderation_state END AS state
        FROM discussions WHERE id = ANY(${sql.param(discussions)}::uuid[])`);
      fill('discussion', result.rows);
    }
    const lists = idsOf('list');
    if (lists.length > 0) {
      const result = await db.execute<{ id: string; state: EntityState }>(sql`
        SELECT id, moderation_state AS state FROM lists WHERE id = ANY(${sql.param(lists)}::uuid[])`);
      fill('list', result.rows);
    }
    const users = idsOf('user');
    if (users.length > 0) {
      const result = await db.execute<{ id: string; state: EntityState }>(sql`
        SELECT id, 'visible'::text AS state FROM users WHERE id = ANY(${sql.param(users)}::uuid[])`);
      fill('user', result.rows);
    }
    return states;
  },

  /** Sets a review's, comment's, list's or discussion's state (the caller holds its row lock). */
  async setState(
    db: DbExecutor,
    type: Exclude<ReportEntityType, 'user'>,
    id: string,
    state: ModerationState,
  ): Promise<void> {
    const table = {
      review: 'reviews',
      comment: 'comments',
      list: 'lists',
      discussion: 'discussions',
    }[type];
    await db.execute(
      sql`UPDATE ${sql.raw(table)} SET moderation_state = ${state}::text WHERE id = ${id}::uuid`,
    );
  },

  /**
   * What each moderated thing's author is told: the latest hide or remove of it.
   * `entity_id` is unique across the types (UUIDv7), so one lookup serves a type.
   */
  async notices(
    db: DbExecutor,
    type: Exclude<ReportEntityType, 'user'>,
    ids: string[],
  ): Promise<Map<string, NoticeRow>> {
    if (ids.length === 0) return new Map();
    const result = await db.execute<NoticeRow>(sql`
      SELECT DISTINCT ON (a.entity_id) a.entity_id, a.category, a.message, ${ISO('a.created_at')} AS at
      FROM moderation_actions a
      WHERE a.entity_type = ${type}::text AND a.entity_id = ANY(${sql.param(ids)}::uuid[])
        AND a.action IN ('hide', 'remove')
      ORDER BY a.entity_id, a.created_at DESC, a.id DESC
    `);
    return new Map(result.rows.map((row) => [row.entity_id, row]));
  },

  // ── Reports ────────────────────────────────────────────────────────────────

  /** Serialises one person's reporting, so the hourly cap is exact. */
  async lockReporter(db: DbExecutor, reporterId: string): Promise<void> {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`reports:${reporterId}`}, 0))`,
    );
  },

  async reportsSince(db: DbExecutor, reporterId: string, seconds: number): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM reports
      WHERE reporter_id = ${reporterId}::uuid AND created_at > now() - make_interval(secs => ${seconds})
    `);
    return result.rows[0]!.n;
  },

  /** Files the report; false when this person already has an open one on the thing. */
  async insertReport(
    db: DbExecutor,
    report: {
      reporterId: string;
      entityType: ReportEntityType;
      entityId: string;
      ownerId: string | null;
      reason: ReportReason;
      details: string | null;
      snapshot: Record<string, unknown>;
    },
  ): Promise<boolean> {
    const result = await db.execute(sql`
      INSERT INTO reports (reporter_id, entity_type, entity_id, entity_owner_id, reason, details, snapshot)
      VALUES (${report.reporterId}::uuid, ${report.entityType}::text, ${report.entityId}::uuid,
              ${report.ownerId}::uuid, ${report.reason}::text, ${report.details}::text,
              ${JSON.stringify(report.snapshot)}::jsonb)
      ON CONFLICT (reporter_id, entity_type, entity_id) WHERE status = 'open' DO NOTHING
      RETURNING id
    `);
    return result.rows.length > 0;
  },

  async openReportCount(db: DbExecutor, type: ReportEntityType, id: string): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM reports
      WHERE entity_type = ${type}::text AND entity_id = ${id}::uuid AND status = 'open'
    `);
    return result.rows[0]!.n;
  },

  /** Closes every open report on the thing with this decision; returns how many. */
  async resolveReports(
    db: DbExecutor,
    params: {
      type: ReportEntityType;
      id: string;
      actionId: string;
      status: 'actioned' | 'dismissed';
    },
  ): Promise<number> {
    const result = await db.execute(sql`
      UPDATE reports SET status = ${params.status}::text, resolved_at = now(), action_id = ${params.actionId}::uuid
      WHERE entity_type = ${params.type}::text AND entity_id = ${params.id}::uuid AND status = 'open'
    `);
    return result.rowCount ?? 0;
  },

  /** The queue: things with open reports, grouped, oldest first or most reported first. */
  async casePage(
    db: DbExecutor,
    params: {
      sort: 'oldest' | 'most_reported';
      entityType?: ReportEntityType;
      reason?: ReportReason;
      after: { count?: number; at: string; type: string; id: string } | null;
      limit: number;
    },
  ): Promise<CaseRow[]> {
    const { sort, entityType, reason, after, limit } = params;
    const keyset = after
      ? sort === 'oldest'
        ? sql`WHERE (c.first_at, c.entity_type, c.entity_id) > (${after.at}::timestamptz, ${after.type}::text, ${after.id}::uuid)`
        : sql`WHERE (c.report_count < ${after.count ?? 0}::int
                 OR (c.report_count = ${after.count ?? 0}::int
                     AND (c.first_at, c.entity_type, c.entity_id) > (${after.at}::timestamptz, ${after.type}::text, ${after.id}::uuid)))`
      : sql``;
    const order =
      sort === 'oldest'
        ? sql`c.first_at ASC, c.entity_type ASC, c.entity_id ASC`
        : sql`c.report_count DESC, c.first_at ASC, c.entity_type ASC, c.entity_id ASC`;
    const result = await db.execute<CaseRow>(sql`
      SELECT c.entity_type, c.entity_id, c.report_count, ${ISO('c.first_at')} AS first_at,
             ${ISO('c.last_at')} AS last_at, c.owner_id, c.label, c.excerpt
      FROM (
        SELECT r.entity_type, r.entity_id, count(*)::int AS report_count,
               min(r.created_at) AS first_at, max(r.created_at) AS last_at,
               (array_agg(r.entity_owner_id ORDER BY r.created_at DESC))[1] AS owner_id,
               (array_agg(r.snapshot->>'label' ORDER BY r.created_at DESC))[1] AS label,
               (array_agg(r.snapshot->>'excerpt' ORDER BY r.created_at DESC))[1] AS excerpt
        FROM reports r
        WHERE r.status = 'open'
          ${entityType ? sql`AND r.entity_type = ${entityType}::text` : sql``}
        GROUP BY r.entity_type, r.entity_id
        ${reason ? sql`HAVING bool_or(r.reason = ${reason}::text)` : sql``}
      ) c
      ${keyset}
      ORDER BY ${order}
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** Open reports by reason for these things. */
  async reasonCounts(
    db: DbExecutor,
    refs: Array<{ type: ReportEntityType; id: string }>,
  ): Promise<Map<string, Array<{ reason: ReportReason; count: number }>>> {
    const out = new Map<string, Array<{ reason: ReportReason; count: number }>>();
    if (refs.length === 0) return out;
    const result = await db.execute<{
      entity_type: ReportEntityType;
      entity_id: string;
      reason: ReportReason;
      n: number;
    }>(sql`
      SELECT r.entity_type, r.entity_id, r.reason, count(*)::int AS n
      FROM unnest(${sql.param(refs.map((ref) => ref.type))}::text[],
                  ${sql.param(refs.map((ref) => ref.id))}::uuid[]) AS x(type, id)
      JOIN reports r ON r.entity_type = x.type AND r.entity_id = x.id AND r.status = 'open'
      GROUP BY r.entity_type, r.entity_id, r.reason
      ORDER BY n DESC, r.reason
    `);
    for (const row of result.rows) {
      const key = `${row.entity_type}:${row.entity_id}`;
      const list = out.get(key) ?? [];
      list.push({ reason: row.reason, count: row.n });
      out.set(key, list);
    }
    return out;
  },

  /** Every report about a thing, newest first (open ones and the resolved). */
  async reportsOf(
    db: DbExecutor,
    type: ReportEntityType,
    id: string,
    limit: number,
  ): Promise<ReportRow[]> {
    const result = await db.execute<ReportRow>(sql`
      SELECT r.id, r.reporter_id, r.reason, r.details, r.snapshot, r.status,
             ${ISO('r.created_at')} AS created_at,
             CASE WHEN r.resolved_at IS NULL THEN NULL ELSE ${ISO('r.resolved_at')} END AS resolved_at,
             r.action_id
      FROM reports r
      WHERE r.entity_type = ${type}::text AND r.entity_id = ${id}::uuid
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ${limit}
    `);
    return result.rows;
  },

  /** The person the thing's open reports name as accountable (they survive the thing's deletion). */
  async reportedOwner(db: DbExecutor, type: ReportEntityType, id: string): Promise<string | null> {
    const result = await db.execute<{ owner_id: string | null }>(sql`
      SELECT entity_owner_id AS owner_id FROM reports
      WHERE entity_type = ${type}::text AND entity_id = ${id}::uuid AND entity_owner_id IS NOT NULL
      ORDER BY created_at DESC LIMIT 1
    `);
    return result.rows[0]?.owner_id ?? null;
  },

  // ── Decisions ──────────────────────────────────────────────────────────────

  async insertAction(
    db: DbExecutor,
    action: {
      moderatorId: string;
      action: ModerationAction;
      entityType: ReportEntityType;
      entityId: string;
      targetUserId: string | null;
      category: ReportReason | null;
      message: string | null;
      note: string | null;
      expiresAt: string | null;
      subject: { label: string; path: string | null };
    },
  ): Promise<ActionRow> {
    const result = await db.execute<ActionRow>(sql`
      INSERT INTO moderation_actions AS a (moderator_id, action, entity_type, entity_id, target_user_id,
        category, message, note, expires_at, subject)
      VALUES (${action.moderatorId}::uuid, ${action.action}::text, ${action.entityType}::text,
              ${action.entityId}::uuid, ${action.targetUserId}::uuid, ${action.category}::text,
              ${action.message}::text, ${action.note}::text, ${action.expiresAt}::timestamptz,
              ${JSON.stringify(action.subject)}::jsonb)
      RETURNING ${ACTION_COLUMNS}
    `);
    return result.rows[0]!;
  },

  async actionsByIds(db: DbExecutor, ids: string[]): Promise<ActionRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<ActionRow>(sql`
      SELECT ${ACTION_COLUMNS} FROM moderation_actions a WHERE a.id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  /** The log, newest first, optionally narrowed. */
  async actionPage(
    db: DbExecutor,
    params: {
      entityType?: ReportEntityType;
      entityId?: string;
      targetUserId?: string;
      moderatorId?: string;
      action?: ModerationAction;
      after: { at: string; id: string } | null;
      limit: number;
    },
  ): Promise<ActionRow[]> {
    const { entityType, entityId, targetUserId, moderatorId, action, after, limit } = params;
    const result = await db.execute<ActionRow>(sql`
      SELECT ${ACTION_COLUMNS} FROM moderation_actions a
      WHERE TRUE
        ${entityType ? sql`AND a.entity_type = ${entityType}::text` : sql``}
        ${entityId ? sql`AND a.entity_id = ${entityId}::uuid` : sql``}
        ${targetUserId ? sql`AND a.target_user_id = ${targetUserId}::uuid` : sql``}
        ${moderatorId ? sql`AND a.moderator_id = ${moderatorId}::uuid` : sql``}
        ${action ? sql`AND a.action = ${action}::text` : sql``}
        ${after ? sql`AND (a.created_at, a.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY a.created_at DESC NULLS LAST, a.id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  /** The latest suspension decided for a person (what they are told while it lasts). */
  async latestSuspension(db: DbExecutor, userId: string): Promise<ActionRow | undefined> {
    const result = await db.execute<ActionRow>(sql`
      SELECT ${ACTION_COLUMNS} FROM moderation_actions a
      WHERE a.target_user_id = ${userId}::uuid AND a.action = 'suspend'
      ORDER BY a.created_at DESC, a.id DESC LIMIT 1
    `);
    return result.rows[0];
  },

  // ── People ─────────────────────────────────────────────────────────────────

  async users(db: DbExecutor, ids: string[]): Promise<AdminUserRow[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<AdminUserRow>(sql`
      SELECT ${ADMIN_USER_COLUMNS} FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
      WHERE u.id = ANY(${sql.param(ids)}::uuid[])
    `);
    return result.rows;
  },

  /** A person's row, locked, for a decision about them. */
  async lockUser(
    db: DbExecutor,
    id: string,
  ): Promise<
    | {
        id: string;
        username: string;
        role: UserRole;
        status: AccountStatus;
        suspended_until: string | null;
      }
    | undefined
  > {
    const result = await db.execute<{
      id: string;
      username: string;
      role: UserRole;
      status: AccountStatus;
      suspended_until: string | null;
    }>(sql`
      SELECT id, username, role, status,
             CASE WHEN suspended_until IS NULL THEN NULL ELSE ${ISO('suspended_until')} END AS suspended_until
      FROM users WHERE id = ${id}::uuid FOR UPDATE
    `);
    return result.rows[0];
  },

  /** Does this moment lie within a year of now? (the database clock decides.) */
  async suspensionEndOk(db: DbExecutor, until: string, maxDays: number): Promise<boolean> {
    const result = await db.execute<{ ok: boolean }>(sql`
      SELECT (${until}::timestamptz > now()
              AND ${until}::timestamptz <= now() + make_interval(days => ${maxDays})) AS ok
    `);
    return result.rows[0]!.ok;
  },

  async suspend(db: DbExecutor, id: string, until: string): Promise<void> {
    // A deactivated account keeps its status; the suspension waits for them to come back.
    await db.execute(sql`
      UPDATE users SET status = CASE WHEN status = 'deactivated' THEN status ELSE 'suspended' END,
                       suspended_until = ${until}::timestamptz
      WHERE id = ${id}::uuid
    `);
  },

  /** Ends a suspension; false when there was none to end. */
  async unsuspend(db: DbExecutor, id: string): Promise<boolean> {
    const result = await db.execute(sql`
      UPDATE users SET status = CASE WHEN status = 'suspended' THEN 'active' ELSE status END,
                       suspended_until = NULL
      WHERE id = ${id}::uuid
        AND ((status = 'suspended' AND suspended_until > now())
             OR (status = 'deactivated' AND suspended_until IS NOT NULL AND suspended_until > now()))
    `);
    return (result.rowCount ?? 0) > 0;
  },

  /** A ban cancels a pending deletion (an account under ban is kept, not erased). */
  async ban(db: DbExecutor, id: string): Promise<void> {
    await db.execute(sql`
      UPDATE users SET status = 'banned', suspended_until = NULL, deletion_requested_at = NULL
      WHERE id = ${id}::uuid
    `);
  },

  async unban(db: DbExecutor, id: string): Promise<void> {
    await db.execute(sql`UPDATE users SET status = 'active' WHERE id = ${id}::uuid`);
  },

  async userPage(
    db: DbExecutor,
    params: {
      q?: string;
      status?: AccountStatus;
      role?: UserRole;
      after: { at: string; id: string } | null;
      limit: number;
    },
  ): Promise<Array<AdminUserRow & { created_at: string }>> {
    const { q, status, role, after, limit } = params;
    // Prefix matches on the username and the display name (accents and case ignored): both have an index.
    const handle = q ? likePrefix(q.toLowerCase()) : null;
    const name = q ? likePrefix(fold(q)) : null;
    const result = await db.execute<AdminUserRow & { created_at: string }>(sql`
      SELECT ${ADMIN_USER_COLUMNS}, ${ISO('u.created_at')} AS created_at
      FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
      WHERE TRUE
        ${handle && name ? sql`AND (u.username LIKE ${handle} OR immutable_unaccent(lower(p.display_name)) LIKE ${name})` : sql``}
        ${status ? sql`AND u.status = ${status}::text` : sql``}
        ${role ? sql`AND u.role = ${role}::text` : sql``}
        ${after ? sql`AND (u.created_at, u.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY u.created_at DESC NULLS LAST, u.id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  async userDetail(
    db: DbExecutor,
    id: string,
  ): Promise<
    | (AdminUserRow & {
        email: string;
        email_verified: boolean;
        created_at: string;
        last_active_at: string | null;
        deletion_requested_at: string | null;
        reviews: number;
        comments: number;
        lists: number;
        discussions: number;
        reports_open: number;
        reports_total: number;
        reports_filed: number;
        actions: number;
      })
    | undefined
  > {
    const result = await db.execute<
      AdminUserRow & {
        email: string;
        email_verified: boolean;
        created_at: string;
        last_active_at: string | null;
        deletion_requested_at: string | null;
        reviews: number;
        comments: number;
        lists: number;
        discussions: number;
        reports_open: number;
        reports_total: number;
        reports_filed: number;
        actions: number;
      }
    >(sql`
      SELECT ${ADMIN_USER_COLUMNS}, u.email::text AS email, (u.email_verified_at IS NOT NULL) AS email_verified,
        ${ISO('u.created_at')} AS created_at,
        CASE WHEN u.last_active_at IS NULL THEN NULL ELSE ${ISO('u.last_active_at')} END AS last_active_at,
        CASE WHEN u.deletion_requested_at IS NULL THEN NULL ELSE ${ISO('u.deletion_requested_at')} END AS deletion_requested_at,
        (SELECT count(*)::int FROM reviews r WHERE r.user_id = u.id AND r.deleted_at IS NULL) AS reviews,
        (SELECT count(*)::int FROM comments c WHERE c.author_id = u.id AND c.deleted_at IS NULL) AS comments,
        (SELECT count(*)::int FROM lists l WHERE l.owner_id = u.id) AS lists,
        (SELECT count(*)::int FROM discussions d WHERE d.author_id = u.id AND d.deleted_at IS NULL) AS discussions,
        (SELECT count(*)::int FROM reports r WHERE r.entity_owner_id = u.id AND r.status = 'open') AS reports_open,
        (SELECT count(*)::int FROM reports r WHERE r.entity_owner_id = u.id) AS reports_total,
        (SELECT count(*)::int FROM reports r WHERE r.reporter_id = u.id) AS reports_filed,
        (SELECT count(*)::int FROM moderation_actions a WHERE a.target_user_id = u.id) AS actions
      FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
      WHERE u.id = ${id}::uuid
    `);
    return result.rows[0];
  },

  // ── Moderated content ──────────────────────────────────────────────────────

  /** Reviews, comments, lists and discussions that are hidden or removed, the most recently decided first. */
  async contentPage(
    db: DbExecutor,
    params: {
      state?: 'hidden' | 'removed';
      type?: Exclude<ReportEntityType, 'user'>;
      after: { at: string; id: string } | null;
      limit: number;
    },
  ): Promise<Array<EntityRow & { decided_at: string }>> {
    const { state, type, after, limit } = params;
    const wanted = (candidate: Exclude<ReportEntityType, 'user'>) => !type || type === candidate;
    const where = (alias: string, deleted: boolean) =>
      sql`${sql.raw(`${alias}.moderation_state`)} <> 'visible'
        ${state ? sql`AND ${sql.raw(`${alias}.moderation_state`)} = ${state}::text` : sql``}
        ${deleted ? sql.raw(`AND ${alias}.deleted_at IS NULL`) : sql``}`;
    const parts: SQL[] = [];
    for (const kind of ['review', 'comment', 'list', 'discussion'] as const) {
      if (!wanted(kind)) continue;
      const { select, lockAlias } = entityQuery(kind);
      parts.push(
        sql`SELECT * FROM (${select} WHERE ${where(lockAlias, kind !== 'list')}) q_${sql.raw(kind)}`,
      );
    }
    if (parts.length === 0) return [];
    const result = await db.execute<EntityRow & { decided_at: string }>(sql`
      SELECT x.*, ${ISO('d.at')} AS decided_at
      FROM (${sql.join(parts, sql` UNION ALL `)}) x
      CROSS JOIN LATERAL (
        SELECT coalesce(
          (SELECT a.created_at FROM moderation_actions a
           WHERE a.entity_type = x.type AND a.entity_id = x.id AND a.action IN ('hide', 'remove')
           ORDER BY a.created_at DESC, a.id DESC LIMIT 1),
          x.created_at::timestamptz) AS at
      ) d
      ${after ? sql`WHERE (d.at, x.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY d.at DESC, x.id DESC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  async overview(db: DbExecutor): Promise<{
    open_cases: number;
    open_reports: number;
    oldest_open_at: string | null;
    actions_7d: number;
    hidden: number;
    removed: number;
    suspended: number;
    banned: number;
  }> {
    const result = await db.execute<{
      open_cases: number;
      open_reports: number;
      oldest_open_at: string | null;
      actions_7d: number;
      hidden: number;
      removed: number;
      suspended: number;
      banned: number;
    }>(sql`
      SELECT
        (SELECT count(*)::int FROM (SELECT 1 FROM reports WHERE status = 'open' GROUP BY entity_type, entity_id) g) AS open_cases,
        (SELECT count(*)::int FROM reports WHERE status = 'open') AS open_reports,
        (SELECT ${ISO('min(created_at)')} FROM reports WHERE status = 'open') AS oldest_open_at,
        (SELECT count(*)::int FROM moderation_actions WHERE created_at > now() - interval '7 days') AS actions_7d,
        (SELECT (SELECT count(*) FROM reviews WHERE moderation_state = 'hidden' AND deleted_at IS NULL)
              + (SELECT count(*) FROM comments WHERE moderation_state = 'hidden' AND deleted_at IS NULL)
              + (SELECT count(*) FROM lists WHERE moderation_state = 'hidden')
              + (SELECT count(*) FROM discussions WHERE moderation_state = 'hidden' AND deleted_at IS NULL))::int AS hidden,
        (SELECT (SELECT count(*) FROM reviews WHERE moderation_state = 'removed' AND deleted_at IS NULL)
              + (SELECT count(*) FROM comments WHERE moderation_state = 'removed' AND deleted_at IS NULL)
              + (SELECT count(*) FROM lists WHERE moderation_state = 'removed')
              + (SELECT count(*) FROM discussions WHERE moderation_state = 'removed' AND deleted_at IS NULL))::int AS removed,
        (SELECT count(*)::int FROM users WHERE status = 'suspended' AND suspended_until > now()) AS suspended,
        (SELECT count(*)::int FROM users WHERE status = 'banned') AS banned
    `);
    return result.rows[0]!;
  },

  // ── Audit trail ────────────────────────────────────────────────────────────

  async auditPage(
    db: DbExecutor,
    params: {
      action?: string;
      actorId?: string;
      after: { at: string; id: string } | null;
      limit: number;
    },
  ): Promise<
    Array<{
      id: string;
      action: string;
      actor_id: string | null;
      entity_type: string | null;
      entity_id: string | null;
      ip: string | null;
      metadata: Record<string, unknown>;
      created_at: string;
    }>
  > {
    const { action, actorId, after, limit } = params;
    const prefix = action ? `${action.replace(/[\\%_]/g, '\\$&')}%` : null;
    const result = await db.execute<{
      id: string;
      action: string;
      actor_id: string | null;
      entity_type: string | null;
      entity_id: string | null;
      ip: string | null;
      metadata: Record<string, unknown>;
      created_at: string;
    }>(sql`
      SELECT l.id, l.action, l.actor_id, l.entity_type, l.entity_id, host(l.ip) AS ip, l.metadata,
             ${ISO('l.created_at')} AS created_at
      FROM audit_log l
      WHERE TRUE
        ${prefix ? sql`AND l.action LIKE ${prefix}` : sql``}
        ${actorId ? sql`AND l.actor_id = ${actorId}::uuid` : sql``}
        ${after ? sql`AND (l.created_at, l.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
      ORDER BY l.created_at DESC NULLS LAST, l.id DESC NULLS LAST
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },

  // ── Maintenance ────────────────────────────────────────────────────────────

  /** Resolved reports are kept this many days; open ones stay until decided. */
  async purgeResolved(db: DbExecutor, days: number): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM reports
      WHERE status <> 'open' AND resolved_at < now() - make_interval(days => ${days})
    `);
    return result.rowCount ?? 0;
  },

  /**
   * Before accounts are erased: what was copied of their things into reports
   * goes with them (only the label stays), so no text outlives the account.
   */
  async releaseUsers(db: DbExecutor, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    await db.execute(sql`
      UPDATE reports SET snapshot = jsonb_build_object('label', snapshot->'label')
      WHERE entity_owner_id = ANY(${sql.param(userIds)}::uuid[])
    `);
  },
};
