import {
  ModerationErrorCode,
  ReviewErrorCode,
  type LikeResult,
  type MediaKind,
  type Page,
  type Review,
  type ReviewCreateBody,
  type ReviewSort,
  type ReviewUpdateBody,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { decodeCursor, toPage, type CursorPayload } from '../../lib/cursor';
import { AppError, invalidField, notFound, unauthenticated } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { fileUrl } from '../../lib/storage';
import { activityRepository } from '../activity/repository';
import type { Viewer } from '../auth/types';
import { noticeOf } from '../moderation/notice';
import { moderationRepository } from '../moderation/repository';
import { notificationRepository } from '../notifications/repository';
import { extractMentions, newMentions, resolveMentions } from '../notifications/mentions';
import type { MediaService } from '../media/service';
import type { SocialService } from '../social/service';
import type { MediaInfo } from '../tracking/repository';
import type { TrackingService } from '../tracking/service';
import { reviewsRepository as repo, type MediaCursor, type ReviewRow } from './repository';
import { DEFAULT_SPOILER_PREFERENCE, isShielded, needsProgress } from './spoilers';

export interface ReviewsServiceDeps {
  db: Database;
  media: MediaService;
  social: SocialService;
  tracking: TrackingService;
}

/** Days a deleted review or comment stays as a tombstone before the nightly job removes it. */
export const TOMBSTONE_DAYS = 30;

const reviewNotFound = () => notFound('No such review');

const reviewExists = (reviewId?: string) =>
  new AppError(409, ReviewErrorCode.ReviewExists, 'You have already reviewed this work', {
    ...(reviewId ? { reviewId } : {}),
  });

const spoilerScopeError = (message: string) =>
  new AppError(400, ReviewErrorCode.InvalidSpoilerScope, message, {
    fields: [{ path: 'body.spoilerThroughMediaId', message }],
  });

function decodeCursorFor(cursor: string | undefined, sort: ReviewSort): MediaCursor | null {
  if (!cursor) return null;
  const keys = sort === 'popular' ? ['l', 'at', 'id'] : ['at', 'id'];
  return decodeCursor(cursor, keys, (c) => {
    if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
    if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
    if (sort === 'popular') {
      if (typeof c.l !== 'number' || !Number.isInteger(c.l) || c.l < 0) throw new Error('l');
      return { likes: c.l, at: c.at, id: c.id };
    }
    return { at: c.at, id: c.id };
  });
}

export function createReviewsService({ db, media, social, tracking }: ReviewsServiceDeps) {
  /**
   * Validates how far a review's spoilers reach. Only series and seasons can
   * limit them to a season or episode below; the work itself means "all of it".
   */
  async function resolveScope(
    executor: DbExecutor,
    info: MediaInfo,
    containsSpoilers: boolean,
    through: string | null | undefined,
  ): Promise<string | null> {
    if (through === undefined || through === null || through === info.id) return null;
    if (!containsSpoilers) throw spoilerScopeError('Mark the review as having spoilers first');
    if (!info.tracksProgress) {
      throw spoilerScopeError('Only series and seasons can limit spoilers to part of the work');
    }
    if (!(await repo.isDescendant(executor, info.id, through))) {
      throw spoilerScopeError('That is not a season or episode of this work');
    }
    return through;
  }

  /** The viewing a review is about: one of the author's own entries for the same work. */
  async function resolveEntry(
    executor: DbExecutor,
    userId: string,
    mediaId: string,
    entryId: string,
  ): Promise<string> {
    if (!(await repo.ownsDiaryEntry(executor, userId, mediaId, entryId))) {
      throw invalidField(
        'body.diaryEntryId',
        'That is not one of your diary entries for this work',
      );
    }
    return entryId;
  }

  /**
   * Turns rows into what the viewer may read: the author's rating and the
   * viewing's date only if they may see those, and the text only if they are
   * not behind the spoiler shield (the text of a shielded review is never sent).
   */
  async function present(
    viewer: Viewer | null,
    rows: ReviewRow[],
    revealed = false,
  ): Promise<Review[]> {
    if (rows.length === 0) return [];
    const viewerId = viewer?.userId ?? null;
    const mediaIds = [
      ...new Set(
        rows.flatMap((row) =>
          row.spoiler_through_media_id
            ? [row.media_id, row.spoiler_through_media_id]
            : [row.media_id],
        ),
      ),
    ];
    const summaries = new Map(
      (await media.summariesByIds(mediaIds)).map((item) => [item.id, item]),
    );
    const preference = viewerId
      ? (await social.getSettings(viewerId)).showSpoilers
      : DEFAULT_SPOILER_PREFERENCE;
    const inputOf = (row: ReviewRow) => ({
      containsSpoilers: row.contains_spoilers,
      isAuthor: row.user_id === viewerId,
      preference,
      revealed,
    });
    const targets = new Set(
      rows
        .filter((row) => needsProgress(inputOf(row)))
        .map((row) => row.spoiler_through_media_id ?? row.media_id),
    );
    const covered = viewerId
      ? await repo.coveredTargets(db, viewerId, [...targets])
      : new Set<string>();
    // Only the author ever reads a moderated review (the SQL guarantees it), with a notice.
    const notices = await moderationRepository.notices(
      db,
      'review',
      rows.filter((row) => row.moderation_state !== 'visible').map((row) => row.id),
    );

    return rows.flatMap((row) => {
      const summary = summaries.get(row.media_id);
      if (!summary) return [];
      const isAuthor = row.user_id === viewerId;
      if (row.moderation_state !== 'visible' && !isAuthor) return [];
      const shielded = isShielded({
        ...inputOf(row),
        covered: covered.has(row.spoiler_through_media_id ?? row.media_id),
      });
      return [
        {
          id: row.id,
          media: summary,
          author: {
            id: row.user_id,
            username: row.username,
            displayName: row.display_name,
            avatarUrl: fileUrl(row.avatar_key),
          },
          rating: row.ratings_visible ? row.rating : null,
          // A removed review's text is withheld from its author too.
          body: shielded || row.moderation_state === 'removed' ? null : row.body,
          shielded,
          containsSpoilers: row.contains_spoilers,
          spoilerThrough: row.spoiler_through_media_id
            ? (summaries.get(row.spoiler_through_media_id) ?? null)
            : null,
          watchedOn: row.watched_on,
          diaryEntryId: isAuthor ? row.diary_entry_id : null,
          likeCount: row.like_count,
          commentCount: row.comment_count,
          likedByMe: row.liked_by_me,
          publishedAt: new Date(row.published_at).toISOString(),
          editedAt: row.edited_at ? new Date(row.edited_at).toISOString() : null,
          moderation: noticeOf(row.moderation_state, notices.get(row.id)),
        },
      ];
    });
  }

  async function get(viewer: Viewer | null, id: string, revealed = false): Promise<Review> {
    const row = await repo.find(db, viewer?.userId ?? null, id);
    if (!row) throw reviewNotFound();
    const [review] = await present(viewer, [row], revealed);
    if (!review) throw reviewNotFound();
    return review;
  }

  async function pageOf(
    viewer: Viewer | null,
    rows: ReviewRow[],
    limit: number,
    toCursor: (row: ReviewRow) => CursorPayload,
  ): Promise<Page<Review>> {
    const page = toPage(rows, limit, (row) => row, toCursor);
    return { items: await present(viewer, page.items), nextCursor: page.nextCursor };
  }

  /** Tells the people a review names (those who exist, are not the author and have not blocked or muted them). */
  async function notifyMentions(
    tx: DbExecutor,
    authorId: string,
    reviewId: string,
    usernames: string[],
  ): Promise<void> {
    const recipientIds = await resolveMentions(tx, usernames, authorId);
    await notificationRepository.mentionedInReview(tx, { reviewId, authorId, recipientIds });
  }

  return {
    get,

    /** The review, with its text even behind a spoiler shield (the viewer asked for it). */
    reveal: (viewer: Viewer | null, id: string) => get(viewer, id, true),

    /** These reviews as the viewer may read them (missing from the map: gone or hidden from them). */
    async byIds(viewer: Viewer | null, ids: string[]): Promise<Map<string, Review>> {
      const rows = await repo.findMany(db, viewer?.userId ?? null, ids);
      return new Map((await present(viewer, rows)).map((review) => [review.id, review]));
    },

    /** The review a viewer is allowed to see, without presenting it (used before commenting and liking). */
    visibleStub: (viewerId: string | null, id: string) => repo.visibleStub(db, viewerId, id),

    /** Publishes a review. One per person per work: a second one is a conflict. */
    async create(viewer: Viewer, body: ReviewCreateBody): Promise<Review> {
      const info = await tracking.infoOf(db, body.mediaId);
      const containsSpoilers = body.containsSpoilers ?? false;
      const through = await resolveScope(db, info, containsSpoilers, body.spoilerThroughMediaId);
      try {
        const id = await db.transaction(async (tx) => {
          const existing = await repo.findMine(tx, viewer.userId, info.id);
          if (existing) throw reviewExists(existing.id);
          const diaryEntryId =
            body.diaryEntryId === undefined
              ? await repo.latestDiaryEntry(tx, viewer.userId, info.id)
              : body.diaryEntryId === null
                ? null
                : await resolveEntry(tx, viewer.userId, info.id, body.diaryEntryId);
          const created = await repo.insert(tx, {
            userId: viewer.userId,
            mediaId: info.id,
            diaryEntryId,
            body: body.body,
            rating: await repo.currentRating(tx, viewer.userId, info.id),
            containsSpoilers,
            spoilerThroughMediaId: through,
          });
          await repo.adjustReviewCount(tx, info.id, 1);
          await activityRepository.reviewed(tx, viewer.userId, created, info.id);
          await notifyMentions(tx, viewer.userId, created, extractMentions(body.body));
          return created;
        });
        return await get(viewer, id);
      } catch (error) {
        if (isUniqueViolation(error, 'reviews_user_media_uniq')) {
          throw reviewExists((await repo.findMine(db, viewer.userId, info.id))?.id);
        }
        throw error;
      }
    },

    /**
     * Edits your review. Saving also takes your current rating as the one shown;
     * it counts as an edit only if the text or spoiler settings changed.
     */
    async update(viewer: Viewer, id: string, body: ReviewUpdateBody): Promise<Review> {
      await db.transaction(async (tx) => {
        const current = await repo.lockOwn(tx, viewer.userId, id);
        if (!current) throw reviewNotFound();
        if (current.moderation_state !== 'visible') {
          throw new AppError(
            409,
            ModerationErrorCode.ContentModerated,
            'Moderators acted on this review, so it cannot be edited. You can delete it.',
          );
        }
        const info = await tracking.infoOf(tx, current.media_id);
        const containsSpoilers = body.containsSpoilers ?? current.contains_spoilers;
        let through =
          body.spoilerThroughMediaId !== undefined
            ? body.spoilerThroughMediaId
            : current.spoiler_through_media_id;
        // Taking the spoiler flag off takes its scope with it, unless a new scope was asked for.
        if (!containsSpoilers && body.spoilerThroughMediaId === undefined) through = null;
        const scope = await resolveScope(tx, info, containsSpoilers, through);
        const diaryEntryId =
          body.diaryEntryId === undefined
            ? current.diary_entry_id
            : body.diaryEntryId === null
              ? null
              : await resolveEntry(tx, viewer.userId, current.media_id, body.diaryEntryId);
        const text = body.body ?? current.body;
        await repo.update(tx, id, {
          body: text,
          rating: await repo.currentRating(tx, viewer.userId, current.media_id),
          containsSpoilers,
          spoilerThroughMediaId: scope,
          diaryEntryId,
          edited:
            text !== current.body ||
            containsSpoilers !== current.contains_spoilers ||
            scope !== current.spoiler_through_media_id,
        });
        // Only the people this edit adds hear of it.
        await notifyMentions(tx, viewer.userId, id, newMentions(text, current.body));
      });
      return get(viewer, id);
    },

    /** Deletes your review: its text goes now, its comments become unreachable. */
    async remove(viewer: Viewer, id: string): Promise<void> {
      await db.transaction(async (tx) => {
        const current = await repo.lockOwn(tx, viewer.userId, id);
        if (!current) throw reviewNotFound();
        await repo.softDelete(tx, id);
        await activityRepository.unreviewed(tx, id);
        await notificationRepository.removeBySubject(tx, id);
        // A moderated review already left the work's count when it stopped being visible.
        if (current.moderation_state === 'visible') {
          await repo.adjustReviewCount(tx, current.media_id, -1);
        }
      });
    },

    /** Idempotent. You cannot like your own review. */
    async like(viewer: Viewer, id: string): Promise<LikeResult> {
      const stub = await repo.visibleStub(db, viewer.userId, id);
      if (!stub) throw reviewNotFound();
      if (stub.user_id === viewer.userId) {
        throw new AppError(400, ReviewErrorCode.OwnContent, 'You cannot like your own review');
      }
      const { likeCount } = await db.transaction(async (tx) => {
        const result = await repo.addLike(tx, id, viewer.userId);
        if (result.added) {
          await notificationRepository.reviewLiked(tx, viewer.userId, id, stub.user_id);
        }
        return result;
      });
      return { liked: true, likeCount };
    },

    /** Idempotent. Works even if the author has since blocked you. */
    async unlike(viewer: Viewer, id: string): Promise<LikeResult> {
      const result = await db.transaction(async (tx) => {
        const removed = await repo.removeLike(tx, id, viewer.userId);
        if (removed?.removed) await notificationRepository.reviewUnliked(tx, viewer.userId, id);
        return removed;
      });
      if (!result) throw reviewNotFound();
      return { liked: false, likeCount: result.likeCount };
    },

    /** Reviews of a work, as far as the viewer may see them. */
    async forMedia(
      viewer: Viewer | null,
      mediaId: string,
      query: { sort: ReviewSort; limit: number; cursor?: string },
    ): Promise<Page<Review>> {
      if (query.sort === 'friends' && !viewer) throw unauthenticated();
      await tracking.infoOf(db, mediaId);
      const rows = await repo.pageForMedia(db, viewer?.userId ?? null, mediaId, {
        sort: query.sort,
        after: decodeCursorFor(query.cursor, query.sort),
        limit: query.limit,
      });
      return pageOf(viewer, rows, query.limit, (row): CursorPayload =>
        query.sort === 'popular'
          ? { l: row.like_count, at: row.published_at, id: row.id }
          : { at: row.published_at, id: row.id },
      );
    },

    /** A user's reviews, newest first. Hidden profiles are 404, like every profile section. */
    async forUser(
      viewer: Viewer | null,
      username: string,
      query: { kind?: MediaKind; limit: number; cursor?: string },
    ): Promise<Page<Review>> {
      const { owner } = await social.sectionOwner(viewer?.userId ?? null, username, 'reviews');
      const rows = await repo.pageForUser(db, viewer?.userId ?? null, owner.id, {
        kind: query.kind,
        after: decodeCursorFor(query.cursor, 'recent'),
        limit: query.limit,
      });
      return pageOf(viewer, rows, query.limit, (row) => ({ at: row.published_at, id: row.id }));
    },

    /** The viewer's own review of a work (none or one). */
    async mine(viewer: Viewer, mediaId: string): Promise<Page<Review>> {
      const row = await repo.findMine(db, viewer.userId, mediaId);
      return { items: row ? await present(viewer, [row]) : [], nextCursor: null };
    },

    /** Nightly: repairs counters that drifted and removes old tombstones. */
    async maintain(): Promise<{ repaired: number; purged: number }> {
      return {
        repaired: await repo.reconcile(db),
        purged: await repo.purgeTombstones(db, TOMBSTONE_DAYS),
      };
    },

    /** Before accounts are erased: their likes, comments and reviews leave other rows' counters. */
    releaseUsers: (userIds: string[], tx: DbExecutor) => repo.releaseUsers(tx, userIds),
  };
}

export type ReviewsService = ReturnType<typeof createReviewsService>;
