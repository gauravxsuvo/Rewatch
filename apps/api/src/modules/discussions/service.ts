import {
  DISCUSSIONS_PER_HOUR,
  DiscussionErrorCode,
  ModerationErrorCode,
  PINNED_PER_SUBJECT,
  ReviewErrorCode,
  type Discussion,
  type DiscussionCreateBody,
  type DiscussionHubKind,
  type DiscussionPermissions,
  type DiscussionSort,
  type DiscussionSubject,
  type DiscussionSummary,
  type DiscussionUpdateBody,
  type MediaSummary,
  type Page,
  type PersonSummary,
  type VoteResult,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { decodeCursor, toPage, type CursorPayload } from '../../lib/cursor';
import { AppError, forbidden, notFound, rateLimited } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { fileUrl } from '../../lib/storage';
import { auditRepository } from '../audit/repository';
import type { RequestContext, Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import { noticeOf } from '../moderation/notice';
import { moderationRepository } from '../moderation/repository';
import { extractMentions, newMentions, resolveMentions } from '../notifications/mentions';
import { notificationRepository } from '../notifications/repository';
import { peopleRepository } from '../people/repository';
import { toPersonSummary } from '../people/service';
import { reviewsRepository } from '../reviews/repository';
import { DEFAULT_SPOILER_PREFERENCE, isShielded, needsProgress } from '../reviews/spoilers';
import type { SocialService } from '../social/service';
import type { MediaInfo } from '../tracking/repository';
import type { TrackingService } from '../tracking/service';
import {
  discussionsRepository as repo,
  type DiscussionCursor,
  type DiscussionRow,
} from './repository';

export interface DiscussionsServiceDeps {
  db: Database;
  media: MediaService;
  social: SocialService;
  tracking: TrackingService;
}

/** Days a deleted discussion stays as a tombstone before the nightly job removes it. */
export const DISCUSSION_TOMBSTONE_DAYS = 30;

const discussionNotFound = () => notFound('No such discussion');

const isStaff = (viewer: Viewer | null) =>
  viewer !== null && (viewer.role === 'moderator' || viewer.role === 'admin');

const unique = <T>(values: Iterable<T>): T[] => [...new Set(values)];

const spoilerScopeError = (message: string) =>
  new AppError(400, ReviewErrorCode.InvalidSpoilerScope, message, {
    fields: [{ path: 'body.spoilerThroughMediaId', message }],
  });

const spoilersNeedAWork = () =>
  new AppError(
    400,
    DiscussionErrorCode.SpoilersNeedAWork,
    'Spoiler warnings are for discussions about a film, series or album',
    {
      fields: [
        {
          path: 'body.containsSpoilers',
          message: 'Spoiler warnings are for discussions about a film, series or album',
        },
      ],
    },
  );

function decodeSubjectCursor(
  cursor: string | undefined,
  sort: DiscussionSort,
): DiscussionCursor | null {
  if (!cursor) return null;
  const keys = sort === 'top' ? ['v', 'at', 'id'] : ['at', 'id'];
  return decodeCursor(cursor, keys, (c) => {
    if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
    if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
    if (sort === 'top') {
      if (typeof c.v !== 'number' || !Number.isInteger(c.v) || c.v < 0) throw new Error('v');
      return { votes: c.v, at: c.at, id: c.id };
    }
    return { at: c.at, id: c.id };
  });
}

function cursorOf(row: DiscussionRow, sort: DiscussionSort): CursorPayload {
  if (sort === 'top') return { v: row.vote_count, at: row.created_at, id: row.id };
  return { at: sort === 'active' ? row.last_activity_at : row.created_at, id: row.id };
}

/**
 * Discussions: conversations about one work or one person (ADR-065). The replies
 * are comments (`comments.discussion_id`), so this service owns the starter, its
 * votes, its lock and pin, its spoiler shield, and the lists; the comments service
 * asks it whether a discussion is open and whether its replies are shielded.
 */
export function createDiscussionsService({ db, media, social, tracking }: DiscussionsServiceDeps) {
  /**
   * Validates how far a discussion's spoilers reach. Only series and seasons can
   * limit them to a season or episode below; the work itself means "all of it".
   */
  async function resolveScope(
    executor: DbExecutor,
    info: MediaInfo,
    containsSpoilers: boolean,
    through: string | null | undefined,
  ): Promise<string | null> {
    if (through === undefined || through === null || through === info.id) return null;
    if (!containsSpoilers) throw spoilerScopeError('Mark the discussion as having spoilers first');
    if (!info.tracksProgress) {
      throw spoilerScopeError('Only series and seasons can limit spoilers to part of the work');
    }
    if (!(await reviewsRepository.isDescendant(executor, info.id, through))) {
      throw spoilerScopeError('That is not a season or episode of this work');
    }
    return through;
  }

  /** The subjects (works and people) of these rows, by id; the ones that cannot be shown are missing. */
  async function subjectsOf(rows: DiscussionRow[]) {
    const mediaIds = unique(
      rows.flatMap((row) =>
        [row.media_id, row.spoiler_through_media_id].filter((id): id is string => id !== null),
      ),
    );
    const personIds = unique(rows.flatMap((row) => (row.person_id ? [row.person_id] : [])));
    const [works, people] = await Promise.all([
      media.summariesByIds(mediaIds),
      peopleRepository.findByIds(db, personIds),
    ]);
    return {
      works: new Map<string, MediaSummary>(works.map((work) => [work.id, work])),
      people: new Map<string, PersonSummary>(
        people.map((person) => [person.id, toPersonSummary(person)]),
      ),
    };
  }

  function subjectOf(
    row: DiscussionRow,
    subjects: Awaited<ReturnType<typeof subjectsOf>>,
  ): DiscussionSubject | undefined {
    if (row.media_id) {
      const work = subjects.works.get(row.media_id);
      return work ? { kind: 'media', media: work } : undefined;
    }
    const person = row.person_id ? subjects.people.get(row.person_id) : undefined;
    return person ? { kind: 'person', person } : undefined;
  }

  function summaryOf(row: DiscussionRow, subject: DiscussionSubject): DiscussionSummary {
    return {
      id: row.id,
      subject,
      author: {
        id: row.author_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: fileUrl(row.avatar_key),
      },
      title: row.title,
      containsSpoilers: row.contains_spoilers,
      voteCount: row.vote_count,
      replyCount: row.reply_count,
      votedByMe: row.voted_by_me,
      pinned: row.pinned,
      locked: row.locked,
      createdAt: new Date(row.created_at).toISOString(),
      lastActivityAt: new Date(row.last_activity_at).toISOString(),
      moderation: null,
    };
  }

  /** What moderators told the author of each moderated discussion in these rows. */
  async function noticesOf(rows: DiscussionRow[]) {
    return moderationRepository.notices(
      db,
      'discussion',
      rows.filter((row) => row.moderation_state !== 'visible').map((row) => row.id),
    );
  }

  /** Rows as list entries for the viewer: no text, so nothing here can give things away. */
  async function summaries(rows: DiscussionRow[]): Promise<DiscussionSummary[]> {
    if (rows.length === 0) return [];
    const [subjects, notices] = await Promise.all([subjectsOf(rows), noticesOf(rows)]);
    return rows.flatMap((row) => {
      const subject = subjectOf(row, subjects);
      if (!subject) return [];
      return [
        {
          ...summaryOf(row, subject),
          moderation: noticeOf(row.moderation_state, notices.get(row.id)),
        },
      ];
    });
  }

  /** May this viewer read the text of a discussion that has spoilers, or are they behind the shield? */
  async function shieldedFor(
    viewerId: string | null,
    stub: {
      author_id: string;
      contains_spoilers: boolean;
      media_id: string | null;
      spoiler_through_media_id: string | null;
    },
    revealed: boolean,
  ): Promise<boolean> {
    const preference = stub.contains_spoilers
      ? viewerId
        ? (await social.getSettings(viewerId)).showSpoilers
        : DEFAULT_SPOILER_PREFERENCE
      : DEFAULT_SPOILER_PREFERENCE;
    const input = {
      containsSpoilers: stub.contains_spoilers,
      isAuthor: stub.author_id === viewerId,
      preference,
      revealed,
    };
    let covered = false;
    const target = stub.spoiler_through_media_id ?? stub.media_id;
    if (viewerId && target && needsProgress(input)) {
      covered = (await reviewsRepository.coveredTargets(db, viewerId, [target])).has(target);
    }
    return isShielded({ ...input, covered });
  }

  function permissionsOf(viewer: Viewer | null, row: DiscussionRow): DiscussionPermissions {
    const own = viewer !== null && viewer.userId === row.author_id;
    const moderated = row.moderation_state !== 'visible';
    return {
      edit: own && !moderated,
      delete: own,
      lock: !moderated && (isStaff(viewer) || (own && !(row.locked && row.locked_by_staff))),
      pin: !moderated && isStaff(viewer),
      reply: viewer !== null && !row.locked && !moderated,
      vote: viewer !== null && !own && !moderated,
    };
  }

  /** One discussion with its text (unless the viewer is behind the shield or it was removed). */
  async function present(
    viewer: Viewer | null,
    row: DiscussionRow,
    revealed: boolean,
  ): Promise<Discussion | undefined> {
    const [subjects, notices] = await Promise.all([subjectsOf([row]), noticesOf([row])]);
    const subject = subjectOf(row, subjects);
    if (!subject) return undefined;
    const shielded = await shieldedFor(viewer?.userId ?? null, row, revealed);
    return {
      ...summaryOf(row, subject),
      moderation: noticeOf(row.moderation_state, notices.get(row.id)),
      // A removed discussion's text is withheld from its author too.
      body: shielded || row.moderation_state === 'removed' ? null : row.body,
      shielded,
      spoilerThrough: row.spoiler_through_media_id
        ? (subjects.works.get(row.spoiler_through_media_id) ?? null)
        : null,
      editedAt: row.edited_at ? new Date(row.edited_at).toISOString() : null,
      lockedByStaff: row.locked && row.locked_by_staff,
      permissions: permissionsOf(viewer, row),
    };
  }

  async function get(viewer: Viewer | null, id: string, revealed = false): Promise<Discussion> {
    const row = await repo.find(db, viewer?.userId ?? null, id);
    const discussion = row ? await present(viewer, row, revealed) : undefined;
    if (!discussion) throw discussionNotFound();
    return discussion;
  }

  /** The pinned ones first (first page only), then the rest in the order asked. */
  async function pageOfSubject(
    viewer: Viewer | null,
    subjectId: string,
    query: { sort: DiscussionSort; limit: number; cursor?: string },
  ): Promise<Page<DiscussionSummary>> {
    const viewerId = viewer?.userId ?? null;
    const after = decodeSubjectCursor(query.cursor, query.sort);
    const [pinnedRows, rows] = await Promise.all([
      after ? Promise.resolve([]) : repo.pinned(db, viewerId, subjectId, PINNED_PER_SUBJECT),
      repo.pageForSubject(db, viewerId, subjectId, { sort: query.sort, after, limit: query.limit }),
    ]);
    const page = toPage(
      rows,
      query.limit,
      (row) => row,
      (row) => cursorOf(row, query.sort),
    );
    return {
      items: await summaries([...pinnedRows, ...page.items]),
      nextCursor: page.nextCursor,
    };
  }

  /** Tells the people a discussion names (those who exist, are not the author and have not blocked or muted them). */
  async function notifyMentions(
    tx: DbExecutor,
    authorId: string,
    discussionId: string,
    usernames: string[],
  ): Promise<void> {
    const recipientIds = await resolveMentions(tx, usernames, authorId);
    await notificationRepository.mentionedInDiscussion(tx, {
      discussionId,
      authorId,
      recipientIds,
    });
  }

  /** Locks the discussion for a change by someone allowed to; deleted ones are gone for everybody. */
  async function lockedRow(tx: DbExecutor, id: string) {
    const current = await repo.lockRow(tx, id);
    if (!current || current.deleted) throw discussionNotFound();
    return current;
  }

  return {
    get,

    /** The discussion with its text even behind a spoiler shield (the viewer asked for it). */
    reveal: (viewer: Viewer | null, id: string) => get(viewer, id, true),

    /** A discussion the viewer may see, for checks that need no more than its author (replies, reports). */
    visibleStub: (viewerId: string | null, id: string) => repo.visibleStub(db, viewerId, id),

    /** Takes the open discussion's row for a reply; undefined when it is gone or not shown. */
    lockForReply: (tx: DbExecutor, id: string) => repo.lockForReply(tx, id),

    /** Is the viewer behind the spoiler shield of this discussion? (Its replies are withheld too.) */
    shieldedFor,

    /** Discussions about a work, as far as the viewer may see them. */
    async forMedia(
      viewer: Viewer | null,
      mediaId: string,
      query: { sort: DiscussionSort; limit: number; cursor?: string },
    ): Promise<Page<DiscussionSummary>> {
      const info = await tracking.infoOf(db, mediaId);
      return pageOfSubject(viewer, info.id, query);
    },

    /** Discussions about a person (a merged person's address leads to the survivor). */
    async forPerson(
      viewer: Viewer | null,
      slug: string,
      query: { sort: DiscussionSort; limit: number; cursor?: string },
    ): Promise<Page<DiscussionSummary>> {
      let person = await peopleRepository.findBySlug(db, slug);
      if (person?.merged_into_id)
        person = await peopleRepository.findById(db, person.merged_into_id);
      if (!person) throw notFound('No such person');
      return pageOfSubject(viewer, person.id, query);
    },

    /** The community page: everything the viewer may see, newest activity first (or newest, or most voted). */
    async hub(
      viewer: Viewer | null,
      query: { sort: DiscussionSort; kind?: DiscussionHubKind; limit: number; cursor?: string },
    ): Promise<Page<DiscussionSummary>> {
      const rows = await repo.pageHub(db, viewer?.userId ?? null, {
        sort: query.sort,
        kind: query.kind,
        after: decodeSubjectCursor(query.cursor, query.sort),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => cursorOf(row, query.sort),
      );
      return { items: await summaries(page.items), nextCursor: page.nextCursor };
    },

    /** Starts a discussion about a work or a person. Ten an hour per person. */
    async create(viewer: Viewer, body: DiscussionCreateBody): Promise<Discussion> {
      const text = body.body ?? '';
      const containsSpoilers = body.containsSpoilers ?? false;
      let mediaId: string | null = null;
      let personId: string | null = null;
      let through: string | null = null;
      if (body.mediaId) {
        const info = await tracking.infoOf(db, body.mediaId);
        mediaId = info.id;
        through = await resolveScope(db, info, containsSpoilers, body.spoilerThroughMediaId);
      } else {
        const person = await peopleRepository.findById(db, body.personId!);
        if (!person) throw notFound('No such person');
        personId = person.merged_into_id ?? person.id;
        if (containsSpoilers || body.spoilerThroughMediaId) throw spoilersNeedAWork();
      }
      const id = await db.transaction(async (tx) => {
        await repo.lockAuthor(tx, viewer.userId);
        if ((await repo.startedSince(tx, viewer.userId, 3600)) >= DISCUSSIONS_PER_HOUR) {
          throw rateLimited(
            3600,
            `You can start ${DISCUSSIONS_PER_HOUR} discussions an hour. Please try again later.`,
          );
        }
        const created = await repo.insert(tx, {
          authorId: viewer.userId,
          mediaId,
          personId,
          title: body.title,
          body: text,
          containsSpoilers,
          spoilerThroughMediaId: through,
        });
        await notifyMentions(tx, viewer.userId, created, extractMentions(text));
        return created;
      });
      return get(viewer, id);
    },

    /** Edits your discussion (title, text, spoiler settings); not once moderators acted on it. */
    async update(viewer: Viewer, id: string, body: DiscussionUpdateBody): Promise<Discussion> {
      await db.transaction(async (tx) => {
        const current = await lockedRow(tx, id);
        if (current.author_id !== viewer.userId) throw discussionNotFound();
        if (current.moderation_state !== 'visible') {
          throw new AppError(
            409,
            ModerationErrorCode.ContentModerated,
            'Moderators acted on this discussion, so it cannot be edited. You can delete it.',
          );
        }
        const title = body.title ?? current.title;
        const text = body.body !== undefined ? (body.body ?? '') : current.body;
        const containsSpoilers = body.containsSpoilers ?? current.contains_spoilers;
        let through =
          body.spoilerThroughMediaId !== undefined
            ? body.spoilerThroughMediaId
            : current.spoiler_through_media_id;
        // Taking the spoiler flag off takes its scope with it, unless a new scope was asked for.
        if (!containsSpoilers && body.spoilerThroughMediaId === undefined) through = null;
        let scope: string | null = null;
        if (current.media_id) {
          const info = await tracking.infoOf(tx, current.media_id);
          scope = await resolveScope(tx, info, containsSpoilers, through);
        } else if (containsSpoilers || through) {
          throw spoilersNeedAWork();
        }
        await repo.update(tx, id, {
          title,
          body: text,
          containsSpoilers,
          spoilerThroughMediaId: scope,
          edited:
            title !== current.title ||
            text !== current.body ||
            containsSpoilers !== current.contains_spoilers ||
            scope !== current.spoiler_through_media_id,
        });
        // Only the people this edit adds hear of it.
        await notifyMentions(tx, viewer.userId, id, newMentions(text, current.body));
      });
      return get(viewer, id);
    },

    /** Deletes your discussion: its text goes now, its replies become unreachable. */
    async remove(viewer: Viewer, id: string): Promise<void> {
      await db.transaction(async (tx) => {
        const current = await lockedRow(tx, id);
        if (current.author_id !== viewer.userId) throw discussionNotFound();
        await repo.softDelete(tx, id);
        await notificationRepository.removeBySubject(tx, id);
      });
    },

    /** Idempotent. You cannot vote for your own discussion. */
    async vote(viewer: Viewer, id: string): Promise<VoteResult> {
      const stub = await repo.visibleStub(db, viewer.userId, id);
      if (!stub) throw discussionNotFound();
      if (stub.author_id === viewer.userId) {
        throw new AppError(
          400,
          ReviewErrorCode.OwnContent,
          'You cannot vote for your own discussion',
        );
      }
      const { voteCount } = await db.transaction((tx) => repo.addVote(tx, id, viewer.userId));
      return { voted: true, voteCount };
    },

    /** Idempotent. Works even if the author has since blocked you. */
    async unvote(viewer: Viewer, id: string): Promise<VoteResult> {
      const result = await db.transaction((tx) => repo.removeVote(tx, id, viewer.userId));
      if (!result) throw discussionNotFound();
      return { voted: false, voteCount: result.voteCount };
    },

    /**
     * Closes a discussion to new replies, or opens it again. Its author can, and
     * so can moderators; what moderators closed only they can open.
     */
    async setLocked(
      viewer: Viewer,
      id: string,
      locked: boolean,
      ctx: RequestContext,
    ): Promise<Discussion> {
      await db.transaction(async (tx) => {
        const current = await lockedRow(tx, id);
        const own = current.author_id === viewer.userId;
        const staff = isStaff(viewer);
        if (!own && !staff) throw discussionNotFound();
        if (current.moderation_state !== 'visible') {
          if (!staff) throw discussionNotFound();
          throw new AppError(
            409,
            ModerationErrorCode.Conflict,
            'Moderators acted on this discussion: restore it before closing or opening it',
          );
        }
        // A moderator acting on someone else's discussion is "staff"; on their own they are its author.
        const byStaff = staff && !own;
        if (locked) {
          // Already closed, and not by a moderator stepping in over its author: nothing to do.
          if (current.locked && (current.locked_by_staff || !byStaff)) return;
        } else {
          if (!current.locked) return;
          if (current.locked_by_staff && !staff) {
            throw new AppError(
              403,
              DiscussionErrorCode.LockedByStaff,
              'Moderators closed this discussion, so only they can open it again',
            );
          }
        }
        await repo.setLocked(tx, id, locked ? { by: viewer.userId, staff: byStaff } : null);
        if (byStaff) {
          await auditRepository.record(tx, {
            action: locked ? 'discussion.lock' : 'discussion.unlock',
            actorId: viewer.userId,
            entityType: 'discussion',
            entityId: id,
            ip: ctx.ip,
            metadata: { authorId: current.author_id },
          });
        }
      });
      return get(viewer, id);
    },

    /** Puts a discussion at the top of its work's or person's list, or takes it down (moderators). */
    async setPinned(
      viewer: Viewer,
      id: string,
      pinned: boolean,
      ctx: RequestContext,
    ): Promise<Discussion> {
      if (!isStaff(viewer)) throw forbidden('Only moderators can pin a discussion');
      await db.transaction(async (tx) => {
        const first = await repo.lockRow(tx, id);
        if (!first || first.deleted) throw discussionNotFound();
        // The pins of one subject are counted under one lock, so the limit holds.
        await repo.lockPins(tx, first.subject_id);
        const current = (await repo.lockRow(tx, id))!;
        if (current.deleted) throw discussionNotFound();
        if (current.moderation_state !== 'visible') {
          throw new AppError(
            409,
            ModerationErrorCode.Conflict,
            'Moderators acted on this discussion: restore it before pinning or unpinning it',
          );
        }
        if (pinned === current.pinned) return;
        if (pinned) {
          if ((await repo.pinnedCount(tx, current.subject_id)) >= PINNED_PER_SUBJECT) {
            throw new AppError(
              409,
              DiscussionErrorCode.PinLimit,
              `At most ${PINNED_PER_SUBJECT} discussions can be pinned. Unpin one first.`,
            );
          }
        }
        await repo.setPinned(tx, id, pinned ? viewer.userId : null);
        await auditRepository.record(tx, {
          action: pinned ? 'discussion.pin' : 'discussion.unpin',
          actorId: viewer.userId,
          entityType: 'discussion',
          entityId: id,
          ip: ctx.ip,
          metadata: { authorId: current.author_id },
        });
      });
      return get(viewer, id);
    },

    /** Nightly: repairs counters that drifted and removes old tombstones. */
    async maintain(): Promise<{ repaired: number; purged: number }> {
      return {
        repaired: await repo.reconcile(db),
        purged: await repo.purgeTombstones(db, DISCUSSION_TOMBSTONE_DAYS),
      };
    },

    /** Before accounts are erased: their votes and replies leave other people's discussions' counters. */
    releaseUsers: (userIds: string[], tx: DbExecutor) => repo.releaseUsers(tx, userIds),
  };
}

export type DiscussionsService = ReturnType<typeof createDiscussionsService>;
