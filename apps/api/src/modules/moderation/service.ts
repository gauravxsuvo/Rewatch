import {
  ADMIN_ONLY_ACTIONS,
  ModerationErrorCode,
  REPORTS_PER_HOUR,
  SUSPENSION_MAX_DAYS,
  type AdminContent,
  type AdminOverview,
  type AdminReport,
  type AdminUser,
  type AdminUserDetail,
  type AdminUsersQuery,
  type AdminContentQuery,
  type AuditEntry,
  type AuditQuery,
  type CaseDetail,
  type ModerationActionBody,
  type ModerationActionRecord,
  type ModerationActionResult,
  type ModerationActionsQuery,
  type ModerationState,
  type MyModeration,
  type Page,
  type ReportCase,
  type ReportCasesQuery,
  type ReportCreateBody,
  type ReportEntityType,
  type UserRole,
  type UserSummary,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { JobName, type JobQueue } from '../../jobs/types';
import { decodeCursor, toPage, type CursorPayload } from '../../lib/cursor';
import {
  AppError,
  badRequest,
  forbidden,
  invalidField,
  notFound,
  rateLimited,
} from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { fileUrl } from '../../lib/storage';
import { auditRepository } from '../audit/repository';
import { authRepository } from '../auth/repository';
import type { RequestContext, Viewer } from '../auth/types';
import { commentsRepository, subjectOf } from '../comments/repository';
import type { CommentsService } from '../comments/service';
import type { DiscussionsService } from '../discussions/service';
import type { ListsService } from '../lists/service';
import { notificationRepository } from '../notifications/repository';
import type { ProfilesService } from '../profiles/service';
import { reviewsRepository } from '../reviews/repository';
import type { ReviewsService } from '../reviews/service';
import type { TrackingService } from '../tracking/service';
import { socialRepository } from '../social/repository';
import {
  moderationRepository as repo,
  type ActionRow,
  type AdminUserRow,
  type EntityRow,
} from './repository';

export interface ModerationServiceDeps {
  db: Database;
  jobs: JobQueue;
  reviews: ReviewsService;
  lists: ListsService;
  comments: CommentsService;
  discussions: DiscussionsService;
  profiles: ProfilesService;
  tracking: TrackingService;
}

/** Resolved reports are kept this long; open ones stay until a moderator decides. */
export const RESOLVED_REPORT_RETENTION_DAYS = 365;

const RANK: Record<UserRole, number> = { user: 0, moderator: 1, admin: 2 };
const SNAPSHOT_EXCERPT = 300;
/** Decisions about an account that also go by email. */
const MAILED_ACTIONS = new Set(['warn', 'suspend', 'unsuspend', 'ban', 'unban']);

const conflict = (message: string) => new AppError(409, ModerationErrorCode.Conflict, message);

const unique = <T>(values: Iterable<T>): T[] => [...new Set(values)];
const iso = (value: string) => new Date(value).toISOString();

/** The start of a text on one line, cut on a code point. */
function cut(text: string, length: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const points = Array.from(flat);
  return points.length <= length ? flat : `${points.slice(0, length).join('').trimEnd()}…`;
}

function summaryOf(row: AdminUserRow): UserSummary {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: fileUrl(row.avatar_key),
  };
}

/** A person for moderators: whatever their status, with a suspension that has not run out yet. */
function adminUserOf(row: AdminUserRow, now = new Date()): AdminUser {
  const until = row.suspended_until ? new Date(row.suspended_until) : null;
  const running = until && until > now ? until : null;
  return {
    ...summaryOf(row),
    role: row.role,
    status: row.status === 'suspended' && !running ? 'active' : row.status,
    suspendedUntil: running ? running.toISOString() : null,
  };
}

function decodeAtId(cursor: string | undefined) {
  return cursor
    ? decodeCursor(cursor, ['at', 'id'], (c) => {
        if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
        if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
        return { at: c.at, id: c.id };
      })
    : null;
}

function decodeCaseCursor(cursor: string | undefined, sort: 'oldest' | 'most_reported') {
  if (!cursor) return null;
  const keys = sort === 'oldest' ? ['at', 't', 'id'] : ['n', 'at', 't', 'id'];
  return decodeCursor(cursor, keys, (c) => {
    if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
    if (
      typeof c.t !== 'string' ||
      !['review', 'comment', 'list', 'discussion', 'user'].includes(c.t)
    ) {
      throw new Error('t');
    }
    if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
    if (sort === 'most_reported') {
      if (typeof c.n !== 'number' || !Number.isInteger(c.n) || c.n < 0) throw new Error('n');
      return { count: c.n, at: c.at, type: c.t, id: c.id };
    }
    return { at: c.at, type: c.t, id: c.id };
  });
}

/**
 * Reports, decisions and the moderators' tools (ADR-039 to ADR-043). Every
 * decision is one transaction: the change, the log entry, the closed reports,
 * the notice to the person and the audit mirror, so nothing is half done.
 */
export function createModerationService({
  db,
  jobs,
  reviews,
  lists,
  comments,
  discussions,
  profiles,
  tracking,
}: ModerationServiceDeps) {
  async function people(ids: Array<string | null>): Promise<Map<string, AdminUserRow>> {
    const wanted = unique(ids.filter((id): id is string => id !== null));
    return new Map((await repo.users(db, wanted)).map((row) => [row.id, row]));
  }

  async function presentActions(rows: ActionRow[]): Promise<ModerationActionRecord[]> {
    const known = await people(rows.flatMap((row) => [row.moderator_id, row.target_user_id]));
    const summary = (id: string | null) => {
      const row = id ? known.get(id) : undefined;
      return row ? summaryOf(row) : null;
    };
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      moderator: summary(row.moderator_id),
      target: summary(row.target_user_id),
      category: row.category,
      message: row.message,
      note: row.note,
      expiresAt: row.expires_at ? iso(row.expires_at) : null,
      subject: row.subject,
      createdAt: iso(row.created_at),
    }));
  }

  function contentOf(row: EntityRow, owners: Map<string, AdminUserRow>): AdminContent {
    const owner = row.owner_id ? owners.get(row.owner_id) : undefined;
    return {
      kind: row.type,
      id: row.id,
      state: row.state,
      deleted: row.deleted,
      label: row.label,
      body: row.body,
      details: row.details,
      path: row.path,
      owner: owner ? adminUserOf(owner) : null,
      createdAt: iso(row.created_at),
    };
  }

  /** Who is accountable for a thing the reporter may open; undefined when they may not open it. */
  async function reportableOwner(
    viewerId: string,
    type: ReportEntityType,
    id: string,
  ): Promise<string | undefined> {
    switch (type) {
      case 'review':
        return (await reviews.visibleStub(viewerId, id))?.user_id;
      case 'comment':
        return (await comments.visibleStub(viewerId, id))?.author_id;
      case 'list':
        return (await lists.visibleStub(viewerId, id))?.owner_id;
      case 'discussion':
        return (await discussions.visibleStub(viewerId, id))?.author_id;
      case 'user': {
        if (!(await socialRepository.isVisibleUser(db, id))) return undefined;
        const blocks = await socialRepository.isBlockedEitherWay(db, viewerId, id);
        return blocks.aBlocksB || blocks.bBlocksA ? undefined : id;
      }
    }
  }

  /** The new state a content decision leads to, or why it cannot be made now. */
  function nextState(
    action: 'hide' | 'remove' | 'restore',
    current: ModerationState,
  ): ModerationState {
    const target: ModerationState =
      action === 'hide' ? 'hidden' : action === 'remove' ? 'removed' : 'visible';
    if (target === current) {
      throw conflict(action === 'restore' ? 'It is already visible' : `It is already ${current}`);
    }
    return target;
  }

  const closeStatus = (action: string) => (action === 'dismiss' ? 'dismissed' : 'actioned');

  return {
    // ── Reports (anyone signed in) ───────────────────────────────────────────

    /**
     * Files a report about something the reporter can open (and not their own).
     * The same person reporting the same thing again while it is open changes
     * nothing. A snapshot of what they saw is kept, so edits and deletions do
     * not erase the evidence.
     */
    async report(viewer: Viewer, body: ReportCreateBody): Promise<{ created: boolean }> {
      const ownerId = await reportableOwner(viewer.userId, body.entityType, body.entityId);
      if (!ownerId) throw notFound('Nothing to report');
      if (ownerId === viewer.userId) {
        throw new AppError(
          400,
          ModerationErrorCode.OwnContent,
          'You cannot report your own content',
        );
      }
      return db.transaction(async (tx) => {
        await repo.lockReporter(tx, viewer.userId);
        if ((await repo.reportsSince(tx, viewer.userId, 3600)) >= REPORTS_PER_HOUR) {
          throw rateLimited(
            3600,
            `You can send ${REPORTS_PER_HOUR} reports an hour. Please try again later.`,
          );
        }
        const entity = await repo.entity(tx, body.entityType, body.entityId);
        if (!entity || entity.deleted) throw notFound('Nothing to report');
        const created = await repo.insertReport(tx, {
          reporterId: viewer.userId,
          entityType: body.entityType,
          entityId: body.entityId,
          ownerId: entity.owner_id,
          reason: body.reason,
          details: body.details ?? null,
          snapshot: {
            label: entity.label,
            excerpt: entity.body ? cut(entity.body, SNAPSHOT_EXCERPT) : null,
            path: entity.path,
            body: entity.body,
            details: entity.details,
            createdAt: entity.created_at,
          },
        });
        return { created };
      });
    },

    // ── Decisions (moderators) ───────────────────────────────────────────────

    /**
     * Records a decision and applies it: content goes to a new state (and the
     * counters that depend on visibility move with it), a person's account
     * changes status, or a case is dismissed. Every open report on the thing is
     * closed by it, the person concerned is told, and the audit trail gets a copy.
     */
    async act(
      moderator: Viewer,
      body: ModerationActionBody,
      ctx: RequestContext,
    ): Promise<ModerationActionResult> {
      const { action, entityType, entityId } = body;
      if (
        (ADMIN_ONLY_ACTIONS as readonly string[]).includes(action) &&
        moderator.role !== 'admin'
      ) {
        throw forbidden('Only admins can do that');
      }

      const done = await db.transaction(async (tx) => {
        let targetUserId: string | null;
        let subject: { label: string; path: string | null };
        let extra: Record<string, unknown> = {};
        let files: string[] = [];

        if (action === 'dismiss') {
          // A case whose thing is gone can still be closed: its reports are the case.
          const [latest] = await repo.reportsOf(tx, entityType, entityId, 1);
          if (!latest || (await repo.openReportCount(tx, entityType, entityId)) === 0) {
            throw conflict('There are no open reports to dismiss');
          }
          const entity = await repo.entity(tx, entityType, entityId);
          targetUserId = entity?.owner_id ?? (await repo.reportedOwner(tx, entityType, entityId));
          subject = entity
            ? { label: entity.label, path: entity.path }
            : {
                label: String(latest.snapshot.label ?? 'Something that was removed'),
                path: null,
              };
        } else if (entityType === 'user') {
          const user = await repo.lockUser(tx, entityId);
          if (!user) throw notFound('No such person');
          if (user.id === moderator.userId) throw forbidden('You cannot do that to yourself');
          if (RANK[moderator.role] <= RANK[user.role]) {
            throw forbidden('You cannot act on someone of your rank or higher');
          }
          targetUserId = user.id;
          subject = { label: `@${user.username}`, path: `/@${user.username}` };

          switch (action) {
            case 'warn':
              break;
            case 'suspend': {
              if (user.status === 'banned') throw conflict('This account is banned');
              if (
                !body.until ||
                !(await repo.suspensionEndOk(tx, body.until, SUSPENSION_MAX_DAYS))
              ) {
                throw invalidField(
                  'body.until',
                  `A suspension ends in the future, within ${SUSPENSION_MAX_DAYS} days`,
                );
              }
              await repo.suspend(tx, user.id, body.until);
              break;
            }
            case 'unsuspend':
              if (!(await repo.unsuspend(tx, user.id)))
                throw conflict('This account is not suspended');
              break;
            case 'ban':
              if (user.status === 'banned') throw conflict('This account is already banned');
              await repo.ban(tx, user.id);
              await authRepository.revokeUserSessions(tx, user.id);
              // Their ratings and the rest stop counting towards every work they touched.
              await tracking.refreshStatsOf(user.id, tx);
              break;
            case 'unban':
              if (user.status !== 'banned') throw conflict('This account is not banned');
              await repo.unban(tx, user.id);
              await tracking.refreshStatsOf(user.id, tx);
              break;
            case 'scrub': {
              const scrubbed = await profiles.scrub(tx, user.id);
              files = scrubbed.files;
              extra = { before: scrubbed.before };
              break;
            }
            default:
              throw badRequest('This applies to a review, comment, list or discussion');
          }
        } else {
          const kind = entityType;
          if (action !== 'hide' && action !== 'remove' && action !== 'restore') {
            throw badRequest('This applies to a person');
          }
          const entity = await repo.entity(tx, kind, entityId, { lock: true });
          if (!entity) throw notFound('No such thing');
          if (entity.deleted) throw conflict('Its author already deleted it');
          const state = nextState(action, entity.state);
          await repo.setState(tx, kind as Exclude<ReportEntityType, 'user'>, entityId, state);
          targetUserId = entity.owner_id;
          subject = { label: entity.label, path: entity.path };

          // Counters follow what is shown: a review counts towards its work, a comment
          // towards its thread, only while visible. Taken last, as everywhere (one row each).
          if ((entity.state === 'visible') !== (state === 'visible')) {
            const delta = state === 'visible' ? 1 : -1;
            if (kind === 'review' && entity.media_id) {
              await reviewsRepository.adjustReviewCount(tx, entity.media_id, delta);
            } else if (kind === 'comment') {
              await commentsRepository.adjustCommentCount(tx, subjectOf(entity), delta);
            }
          }
        }

        const record = await repo.insertAction(tx, {
          moderatorId: moderator.userId,
          action,
          entityType,
          entityId,
          targetUserId,
          category: body.category ?? null,
          message: body.message ?? null,
          note: body.note ?? null,
          expiresAt: action === 'suspend' ? (body.until ?? null) : null,
          subject,
        });
        const resolved = await repo.resolveReports(tx, {
          type: entityType,
          id: entityId,
          actionId: record.id,
          status: closeStatus(action),
        });
        if (targetUserId && action !== 'dismiss') {
          await notificationRepository.moderated(tx, record.id, targetUserId);
          if (MAILED_ACTIONS.has(action)) {
            await jobs.send(JobName.ModerationMail, { actionId: record.id }, { tx });
          }
        }
        await auditRepository.record(tx, {
          action: `moderation.${action}`,
          actorId: moderator.userId,
          entityType,
          entityId,
          ip: ctx.ip,
          metadata: {
            actionId: record.id,
            targetUserId,
            category: body.category ?? null,
            resolvedReports: resolved,
            ...extra,
          },
        });
        return { record, resolved, files };
      });

      if (done.files.length > 0) await profiles.deleteFiles(done.files);
      const [presented] = await presentActions([done.record]);
      return { ...presented!, resolvedReports: done.resolved };
    },

    // ── Reading (moderators) ─────────────────────────────────────────────────

    async overview(): Promise<AdminOverview> {
      const row = await repo.overview(db);
      return {
        openCases: row.open_cases,
        openReports: row.open_reports,
        oldestOpenAt: row.oldest_open_at ? iso(row.oldest_open_at) : null,
        actionsLast7Days: row.actions_7d,
        hiddenContent: row.hidden,
        removedContent: row.removed,
        activeSuspensions: row.suspended,
        banned: row.banned,
      };
    },

    /** The queue: things with open reports (one entry each, however many people reported). */
    async cases(query: ReportCasesQuery): Promise<Page<ReportCase>> {
      const rows = await repo.casePage(db, {
        sort: query.sort,
        entityType: query.entityType,
        reason: query.reason,
        after: decodeCaseCursor(query.cursor, query.sort),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row): CursorPayload =>
          query.sort === 'oldest'
            ? { at: row.first_at, t: row.entity_type, id: row.entity_id }
            : { n: row.report_count, at: row.first_at, t: row.entity_type, id: row.entity_id },
      );
      const refs = page.items.map((row) => ({ type: row.entity_type, id: row.entity_id }));
      const [states, reasons, owners] = await Promise.all([
        repo.entityStates(db, refs),
        repo.reasonCounts(db, refs),
        people(page.items.map((row) => row.owner_id)),
      ]);
      return {
        items: page.items.map((row) => {
          const key = `${row.entity_type}:${row.entity_id}`;
          const owner = row.owner_id ? owners.get(row.owner_id) : undefined;
          return {
            entityType: row.entity_type,
            entityId: row.entity_id,
            reportCount: row.report_count,
            reasons: reasons.get(key) ?? [],
            firstReportedAt: iso(row.first_at),
            lastReportedAt: iso(row.last_at),
            entityState: states.get(key) ?? 'gone',
            owner: owner ? adminUserOf(owner) : null,
            label: row.label ?? 'Something that was removed',
            excerpt: row.excerpt,
          };
        }),
        nextCursor: page.nextCursor,
      };
    },

    /** One thing: as it is now, every report about it, and what moderators did. */
    async caseDetail(type: ReportEntityType, id: string): Promise<CaseDetail> {
      const [entity, reportRows, historyRows] = await Promise.all([
        repo.entity(db, type, id),
        repo.reportsOf(db, type, id, 100),
        repo.actionPage(db, { entityType: type, entityId: id, after: null, limit: 50 }),
      ]);
      if (!entity && reportRows.length === 0 && historyRows.length === 0) {
        throw notFound('No such case');
      }
      const ownerId = entity?.owner_id ?? (await repo.reportedOwner(db, type, id));
      const known = await people([ownerId, ...reportRows.map((row) => row.reporter_id)]);
      const reporter = (row: { reporter_id: string | null }) => {
        const found = row.reporter_id ? known.get(row.reporter_id) : undefined;
        return found ? summaryOf(found) : null;
      };
      const reports: AdminReport[] = reportRows.map((row) => ({
        id: row.id,
        reporter: reporter(row),
        reason: row.reason,
        details: row.details,
        snapshot: row.snapshot,
        status: row.status,
        createdAt: iso(row.created_at),
        resolvedAt: row.resolved_at ? iso(row.resolved_at) : null,
        actionId: row.action_id,
      }));
      const owner = ownerId ? known.get(ownerId) : undefined;
      return {
        entityType: type,
        entityId: id,
        entityState: entity ? (entity.deleted ? 'deleted' : entity.state) : 'gone',
        owner: owner ? adminUserOf(owner) : null,
        content: entity ? contentOf(entity, known) : null,
        reports,
        history: await presentActions(historyRows.slice(0, 50)),
      };
    },

    /** The decision log, newest first. */
    async actions(query: ModerationActionsQuery): Promise<Page<ModerationActionRecord>> {
      const rows = await repo.actionPage(db, {
        entityType: query.entityType,
        entityId: query.entityId,
        targetUserId: query.targetUserId,
        moderatorId: query.moderatorId,
        action: query.action,
        after: decodeAtId(query.cursor),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => ({ at: row.created_at, id: row.id }),
      );
      return { items: await presentActions(page.items), nextCursor: page.nextCursor };
    },

    /** Reviews, comments and lists that are hidden or removed, most recently decided first. */
    async content(query: AdminContentQuery): Promise<Page<AdminContent>> {
      const rows = await repo.contentPage(db, {
        state: query.state,
        type: query.type,
        after: decodeAtId(query.cursor),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => ({ at: row.decided_at, id: row.id }),
      );
      const owners = await people(page.items.map((row) => row.owner_id));
      return {
        items: page.items.map((row) => contentOf(row, owners)),
        nextCursor: page.nextCursor,
      };
    },

    async users(query: AdminUsersQuery): Promise<Page<AdminUser>> {
      const rows = await repo.userPage(db, {
        q: query.q,
        status: query.status,
        role: query.role,
        after: decodeAtId(query.cursor),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => ({ at: row.created_at, id: row.id }),
      );
      const now = new Date();
      return { items: page.items.map((row) => adminUserOf(row, now)), nextCursor: page.nextCursor };
    },

    /** A person with their record. Only admins see the email address. */
    async userDetail(viewer: Viewer, id: string): Promise<AdminUserDetail> {
      const row = await repo.userDetail(db, id);
      if (!row) throw notFound('No such person');
      const history = await repo.actionPage(db, { targetUserId: id, after: null, limit: 20 });
      return {
        user: {
          ...adminUserOf(row),
          email: viewer.role === 'admin' ? row.email : null,
          emailVerified: row.email_verified,
          createdAt: iso(row.created_at),
          lastActiveAt: row.last_active_at ? iso(row.last_active_at) : null,
          deletionRequestedAt: row.deletion_requested_at ? iso(row.deletion_requested_at) : null,
        },
        counts: {
          reviews: row.reviews,
          comments: row.comments,
          lists: row.lists,
          discussions: row.discussions,
          reportsAgainstOpen: row.reports_open,
          reportsAgainstTotal: row.reports_total,
          reportsFiled: row.reports_filed,
          actions: row.actions,
        },
        history: await presentActions(history.slice(0, 20)),
      };
    },

    /** The raw audit trail (admins): sign-ins and account events with their addresses, and every decision. */
    async audit(query: AuditQuery): Promise<Page<AuditEntry>> {
      const rows = await repo.auditPage(db, {
        action: query.action,
        actorId: query.actorId,
        after: decodeAtId(query.cursor),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => ({ at: row.created_at, id: row.id }),
      );
      const known = await people(page.items.map((row) => row.actor_id));
      return {
        items: page.items.map((row) => {
          const actor = row.actor_id ? known.get(row.actor_id) : undefined;
          return {
            id: row.id,
            action: row.action,
            actor: actor ? summaryOf(actor) : null,
            entityType: row.entity_type,
            entityId: row.entity_id,
            ip: row.ip,
            metadata: row.metadata,
            createdAt: iso(row.created_at),
          };
        }),
        nextCursor: page.nextCursor,
      };
    },

    // ── The person's own view ────────────────────────────────────────────────

    /** Where the signed-in person stands: what they were told when suspended, while it lasts. */
    async mine(viewer: Viewer): Promise<MyModeration> {
      if (viewer.status !== 'suspended') return { suspension: null };
      const [user, action] = await Promise.all([
        authRepository.findUserById(db, viewer.userId),
        repo.latestSuspension(db, viewer.userId),
      ]);
      const until = user?.suspendedUntil;
      if (!until || until <= new Date()) return { suspension: null };
      return {
        suspension: {
          until: until.toISOString(),
          category: action?.category ?? null,
          message: action?.message ?? null,
          at: action ? iso(action.created_at) : until.toISOString(),
        },
      };
    },

    // ── Upkeep ───────────────────────────────────────────────────────────────

    /** Nightly: old resolved reports go; open ones stay. */
    maintain: () => repo.purgeResolved(db, RESOLVED_REPORT_RETENTION_DAYS),

    /** Before accounts are erased: the text copied into reports about them goes too. */
    releaseUsers: (userIds: string[], tx: DbExecutor) => repo.releaseUsers(tx, userIds),
  };
}

export type ModerationService = ReturnType<typeof createModerationService>;
