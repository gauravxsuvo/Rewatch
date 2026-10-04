import {
  ModerationErrorCode,
  ReviewErrorCode,
  type Comment,
  type CommentCreateBody,
  type LikeResult,
  type Page,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { decodeCursor, toPage } from '../../lib/cursor';
import { AppError, notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { fileUrl } from '../../lib/storage';
import type { Viewer } from '../auth/types';
import type { ListsService } from '../lists/service';
import { noticeOf } from '../moderation/notice';
import { moderationRepository, type NoticeRow } from '../moderation/repository';
import { extractMentions, newMentions, resolveMentions } from '../notifications/mentions';
import { notificationRepository } from '../notifications/repository';
import type { ReviewsService } from '../reviews/service';
import {
  commentsRepository as repo,
  subjectOf,
  type CommentCursor,
  type CommentRow,
  type CommentSubject,
} from './repository';

export interface CommentsServiceDeps {
  db: Database;
  reviews: ReviewsService;
  lists: ListsService;
}

const commentNotFound = () => notFound('No such comment');

function decodeCommentCursor(cursor: string | undefined): CommentCursor | null {
  return cursor
    ? decodeCursor(cursor, ['at', 'id'], (c) => {
        if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
        if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
        return { at: c.at, id: c.id };
      })
    : null;
}

/**
 * What a viewer reads of a comment. A deleted one has no author and no text. One
 * moderators acted on is a placeholder to everyone but its author, who reads it
 * with the notice (and no text once it was removed).
 */
function present(
  row: CommentRow,
  viewerId: string | null,
  notices: Map<string, NoticeRow>,
): Comment {
  const moderated = !row.deleted && row.moderation_state !== 'visible';
  const own = row.author_id === viewerId;
  const placeholder = row.deleted || (moderated && !own);
  return {
    id: row.id,
    reviewId: row.review_id,
    listId: row.list_id,
    parentId: row.parent_id,
    author: placeholder
      ? null
      : {
          id: row.author_id,
          username: row.username,
          displayName: row.display_name,
          avatarUrl: fileUrl(row.avatar_key),
        },
    body: placeholder || row.moderation_state === 'removed' ? null : row.body,
    deleted: row.deleted,
    likeCount: placeholder ? 0 : row.like_count,
    likedByMe: row.liked_by_me,
    replyCount: row.reply_count,
    createdAt: new Date(row.created_at).toISOString(),
    editedAt: row.edited_at ? new Date(row.edited_at).toISOString() : null,
    moderation: moderated
      ? noticeOf(row.moderation_state, notices.get(row.id), { others: !own })
      : null,
  };
}

export function createCommentsService({ db, reviews, lists }: CommentsServiceDeps) {
  /**
   * The review or list exists for the viewer, or 404: comments are as visible as
   * what they hang under. Returns who owns it.
   */
  async function requireSubject(
    viewerId: string | null,
    subject: CommentSubject,
  ): Promise<{ ownerId: string }> {
    const found = await findSubject(viewerId, subject);
    if (!found) throw notFound(subject.kind === 'review' ? 'No such review' : 'No such list');
    return found;
  }

  async function findSubject(
    viewerId: string | null,
    subject: CommentSubject,
  ): Promise<{ ownerId: string } | undefined> {
    if (subject.kind === 'review') {
      const stub = await reviews.visibleStub(viewerId, subject.id);
      return stub ? { ownerId: stub.user_id } : undefined;
    }
    const stub = await lists.visibleStub(viewerId, subject.id);
    return stub ? { ownerId: stub.owner_id } : undefined;
  }

  /**
   * Tells people about a new comment, each at most once: the author of the
   * comment replied to, the owner of the review or list it is on, then whoever
   * it names with `@username`.
   */
  async function notifyComment(
    tx: DbExecutor,
    comment: {
      id: string;
      authorId: string;
      ownerId: string;
      parentAuthorId: string | null;
      body: string;
    },
  ): Promise<void> {
    const told = new Set([comment.authorId]);
    const tell = async (type: 'comment' | 'reply', recipientId: string | null) => {
      if (!recipientId || told.has(recipientId)) return;
      told.add(recipientId);
      await notificationRepository.commented(tx, {
        type,
        commentId: comment.id,
        authorId: comment.authorId,
        recipientId,
      });
    };
    await tell('reply', comment.parentAuthorId);
    await tell('comment', comment.ownerId);
    await mention(tx, comment.id, comment.authorId, extractMentions(comment.body), told);
  }

  async function mention(
    tx: DbExecutor,
    commentId: string,
    authorId: string,
    usernames: string[],
    alreadyTold: Set<string> = new Set(),
  ): Promise<void> {
    const recipientIds = (await resolveMentions(tx, usernames, authorId)).filter(
      (id) => !alreadyTold.has(id),
    );
    await notificationRepository.mentionedInComment(tx, { commentId, authorId, recipientIds });
  }

  /** Presents rows for a viewer; the notices of moderated ones come in one lookup. */
  async function presentAll(rows: CommentRow[], viewerId: string | null): Promise<Comment[]> {
    const notices = await moderationRepository.notices(
      db,
      'comment',
      rows.filter((row) => !row.deleted && row.moderation_state !== 'visible').map((row) => row.id),
    );
    return rows.map((row) => present(row, viewerId, notices));
  }

  async function pageOf(
    rows: CommentRow[],
    limit: number,
    viewerId: string | null,
  ): Promise<Page<Comment>> {
    const page = toPage(
      rows,
      limit,
      (row) => row,
      (row) => ({ at: row.created_at, id: row.id }),
    );
    return { items: await presentAll(page.items, viewerId), nextCursor: page.nextCursor };
  }

  return {
    /** Top-level comments of a review or list, oldest first; replies are fetched per comment. */
    async list(
      viewer: Viewer | null,
      subject: CommentSubject,
      query: { limit: number; cursor?: string },
    ): Promise<Page<Comment>> {
      await requireSubject(viewer?.userId ?? null, subject);
      const rows = await repo.pageOfSubject(db, viewer?.userId ?? null, subject, {
        after: decodeCommentCursor(query.cursor),
        limit: query.limit,
      });
      return pageOf(rows, query.limit, viewer?.userId ?? null);
    },

    /** Replies under a top-level comment, oldest first. */
    async replies(
      viewer: Viewer | null,
      commentId: string,
      query: { limit: number; cursor?: string },
    ): Promise<Page<Comment>> {
      const parent = await repo.topLevel(db, commentId);
      if (!parent) throw commentNotFound();
      await requireSubject(viewer?.userId ?? null, subjectOf(parent));
      const rows = await repo.pageOfReplies(db, viewer?.userId ?? null, commentId, {
        after: decodeCommentCursor(query.cursor),
        limit: query.limit,
      });
      return pageOf(rows, query.limit, viewer?.userId ?? null);
    },

    /** The comment, if the viewer may read it and what it hangs under (used before reporting). */
    async visibleStub(
      viewerId: string | null,
      id: string,
    ): Promise<{ id: string; author_id: string } | undefined> {
      const comment = await repo.visible(db, viewerId, id);
      if (!comment || !(await findSubject(viewerId, subjectOf(comment)))) return undefined;
      return { id: comment.id, author_id: comment.author_id };
    },

    /** Comments on a review or list you can see; `parentId` makes it a reply (one level deep). */
    async create(
      viewer: Viewer,
      subject: CommentSubject,
      body: CommentCreateBody,
    ): Promise<Comment> {
      const { ownerId } = await requireSubject(viewer.userId, subject);
      let parentAuthorId: string | null = null;
      if (body.parentId) {
        const parent = await repo.visible(db, viewer.userId, body.parentId);
        const parentSubject = parent ? subjectOf(parent) : undefined;
        if (!parent || parentSubject?.kind !== subject.kind || parentSubject.id !== subject.id) {
          throw commentNotFound();
        }
        if (parent.parent_id !== null) {
          throw new AppError(
            400,
            ReviewErrorCode.CommentTooDeep,
            'Reply to the top-level comment instead',
            { fields: [{ path: 'body.parentId', message: 'Replies cannot be nested further' }] },
          );
        }
        parentAuthorId = parent.author_id;
      }
      const id = await db.transaction(async (tx) => {
        const created = await repo.insert(tx, {
          authorId: viewer.userId,
          subject,
          parentId: body.parentId ?? null,
          body: body.body,
        });
        await repo.adjustCommentCount(tx, subject, 1);
        await notifyComment(tx, {
          id: created,
          authorId: viewer.userId,
          ownerId,
          parentAuthorId,
          body: body.body,
        });
        return created;
      });
      const row = await repo.findOne(db, viewer.userId, id);
      if (!row) throw commentNotFound();
      return (await presentAll([row], viewer.userId))[0]!;
    },

    async update(viewer: Viewer, id: string, body: string): Promise<Comment> {
      await db.transaction(async (tx) => {
        const current = await repo.lockOwnLive(tx, viewer.userId, id);
        if (!current) throw commentNotFound();
        if (current.moderation_state !== 'visible') {
          throw new AppError(
            409,
            ModerationErrorCode.ContentModerated,
            'Moderators acted on this comment, so it cannot be edited. You can delete it.',
          );
        }
        await repo.updateBody(tx, id, body, body !== current.body);
        // Only the people this edit adds hear of it.
        await mention(tx, id, viewer.userId, newMentions(body, current.body));
      });
      const row = await repo.findOne(db, viewer.userId, id);
      if (!row) throw commentNotFound();
      return (await presentAll([row], viewer.userId))[0]!;
    },

    /**
     * The author may delete their comment, and so may the owner of the review
     * or list it is under (they moderate their own thread). Idempotent.
     */
    async remove(viewer: Viewer, id: string): Promise<void> {
      await db.transaction(async (tx) => {
        const current = await repo.lockForDelete(tx, id);
        if (!current) throw commentNotFound();
        const isAuthor = current.author_id === viewer.userId;
        const isSubjectOwner = current.subject_owner_id === viewer.userId && current.subject_live;
        if (!isAuthor && !isSubjectOwner) throw commentNotFound();
        if (current.deleted) return;
        await repo.softDelete(tx, id);
        // A moderated comment already left its thread's count when it stopped being visible.
        if (current.moderation_state === 'visible') {
          await repo.adjustCommentCount(tx, subjectOf(current), -1);
        }
        await notificationRepository.removeBySubject(tx, id);
      });
    },

    async like(viewer: Viewer, id: string): Promise<LikeResult> {
      const comment = await repo.visible(db, viewer.userId, id);
      if (!comment) throw commentNotFound();
      await requireSubject(viewer.userId, subjectOf(comment));
      if (comment.author_id === viewer.userId) {
        throw new AppError(400, ReviewErrorCode.OwnContent, 'You cannot like your own comment');
      }
      const { likeCount } = await db.transaction(async (tx) => {
        const result = await repo.addLike(tx, id, viewer.userId);
        if (result.added) {
          await notificationRepository.commentLiked(tx, viewer.userId, id, comment.author_id);
        }
        return result;
      });
      return { liked: true, likeCount };
    },

    async unlike(viewer: Viewer, id: string): Promise<LikeResult> {
      const result = await db.transaction(async (tx) => {
        const removed = await repo.removeLike(tx, id, viewer.userId);
        if (removed?.removed) await notificationRepository.commentUnliked(tx, viewer.userId, id);
        return removed;
      });
      if (!result) throw commentNotFound();
      return { liked: false, likeCount: result.likeCount };
    },
  };
}

export type CommentsService = ReturnType<typeof createCommentsService>;
