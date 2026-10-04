import {
  OPTIONAL_NOTIFICATION_TYPES,
  UNREAD_COUNT_CAP,
  type ActivityRef,
  type CommentRef,
  type DiscussionRef,
  type ListRef,
  type MediaSummary,
  type Notification,
  type NotificationPreferences,
  type NotificationPreferencesUpdate,
  type NotificationsQuery,
  type NotificationsReadBody,
  type Page,
  type ReviewRef,
  type UnreadCount,
  type UserSummary,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { decodeCursor, toPage } from '../../lib/cursor';
import { isUuid } from '../../lib/ids';
import type { Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import { noticeSubject } from '../moderation/notice';
import { peopleRepository } from '../people/repository';
import { toPersonSummary } from '../people/service';
import type { SocialService } from '../social/service';
import {
  notificationRepository as repo,
  type CommentRefRow,
  type NotificationCursor,
  type NotificationRow,
} from './repository';

export interface NotificationsServiceDeps {
  db: Database;
  media: MediaService;
  social: SocialService;
}

/** Read notifications are kept this long; unread ones, and anything else, up to a year. */
export const READ_RETENTION_DAYS = 90;
export const MAX_AGE_DAYS = 365;

const EXCERPT_LENGTH = 140;

function decodeNotificationCursor(cursor: string | undefined): NotificationCursor | null {
  return cursor
    ? decodeCursor(cursor, ['at', 'id'], (c) => {
        if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
        if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
        return { at: c.at, id: c.id };
      })
    : null;
}

/** The start of a comment on one line, cut at a word-free boundary on code points. */
export function excerptOf(text: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat === '') return null;
  const points = Array.from(flat);
  return points.length <= EXCERPT_LENGTH
    ? flat
    : `${points.slice(0, EXCERPT_LENGTH).join('').trimEnd()}…`;
}

const unique = <T>(values: Iterable<T>): T[] => [...new Set(values)];

/**
 * The notification centre. A notification is a pointer to its subject and the
 * people behind it (ADR-036): the repository decides which ones the recipient
 * can see, and this service reads what to show from the subjects, so a card
 * always says what the subject says now.
 */
export function createNotificationsService({ db, media, social }: NotificationsServiceDeps) {
  /** Turns rows into cards. A card whose subject cannot be read any more is left out. */
  async function present(rows: NotificationRow[]): Promise<Notification[]> {
    if (rows.length === 0) return [];
    const idsOf = (entity: NotificationRow['entity_type']) =>
      unique(rows.filter((row) => row.entity_type === entity).map((row) => row.entity_id));

    const [comments, directReviews, directLists, directDiscussions, activities, decisions] =
      await Promise.all([
        repo.commentRefs(db, idsOf('comment')),
        repo.reviewRefs(db, idsOf('review')),
        repo.listRefs(db, idsOf('list')),
        repo.discussionRefs(db, idsOf('discussion')),
        repo.activityRefs(db, idsOf('activity')),
        repo.decisionRefs(db, idsOf('moderation_action')),
      ]);
    // Comments hang under reviews, lists and discussions that no notification names directly.
    const haveReview = new Set(directReviews.map((review) => review.id));
    const haveList = new Set(directLists.map((list) => list.id));
    const haveDiscussion = new Set(directDiscussions.map((discussion) => discussion.id));
    const [moreReviews, moreLists, moreDiscussions] = await Promise.all([
      repo.reviewRefs(
        db,
        unique(
          comments.flatMap((c) =>
            c.review_id && !haveReview.has(c.review_id) ? [c.review_id] : [],
          ),
        ),
      ),
      repo.listRefs(
        db,
        unique(comments.flatMap((c) => (c.list_id && !haveList.has(c.list_id) ? [c.list_id] : []))),
      ),
      repo.discussionRefs(
        db,
        unique(
          comments.flatMap((c) =>
            c.discussion_id && !haveDiscussion.has(c.discussion_id) ? [c.discussion_id] : [],
          ),
        ),
      ),
    ]);
    const reviews = new Map(
      [...directReviews, ...moreReviews].map((review) => [review.id, review]),
    );
    const lists = new Map([...directLists, ...moreLists].map((list) => [list.id, list]));
    const discussions = new Map(
      [...directDiscussions, ...moreDiscussions].map((discussion) => [discussion.id, discussion]),
    );

    const [users, works, peopleRows] = await Promise.all([
      social.summariesByIds(
        unique([
          ...rows.flatMap((row) => row.actor_ids),
          ...[...reviews.values()].map((review) => review.user_id),
          ...[...lists.values()].map((list) => list.owner_id),
          ...[...discussions.values()].map((discussion) => discussion.author_id),
        ]),
      ),
      media.summariesByIds(
        unique([
          ...[...reviews.values()].map((review) => review.media_id),
          ...activities.flatMap((activity) => (activity.media_id ? [activity.media_id] : [])),
          ...[...discussions.values()].flatMap((discussion) =>
            discussion.media_id ? [discussion.media_id] : [],
          ),
        ]),
      ),
      peopleRepository.findByIds(
        db,
        unique(
          [...discussions.values()].flatMap((discussion) =>
            discussion.person_id ? [discussion.person_id] : [],
          ),
        ),
      ),
    ]);
    const workById = new Map<string, MediaSummary>(works.map((work) => [work.id, work]));
    const personById = new Map(peopleRows.map((person) => [person.id, toPersonSummary(person)]));
    const commentById = new Map(comments.map((comment) => [comment.id, comment]));
    const activityById = new Map(activities.map((activity) => [activity.id, activity]));
    const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));

    const reviewRef = (id: string): ReviewRef | undefined => {
      const review = reviews.get(id);
      const author = review && users.get(review.user_id);
      const work = review && workById.get(review.media_id);
      return review && author && work ? { id, author, media: work } : undefined;
    };
    const listRef = (id: string): ListRef | undefined => {
      const list = lists.get(id);
      const owner = list && users.get(list.owner_id);
      return list && owner ? { id, slug: list.slug, title: list.title, owner } : undefined;
    };
    const discussionRef = (id: string): DiscussionRef | undefined => {
      const discussion = discussions.get(id);
      const author = discussion && users.get(discussion.author_id);
      if (!discussion || !author) return undefined;
      if (discussion.media_id) {
        const work = workById.get(discussion.media_id);
        return work
          ? { id, title: discussion.title, author, about: { kind: 'media', media: work } }
          : undefined;
      }
      const person = discussion.person_id ? personById.get(discussion.person_id) : undefined;
      return person
        ? { id, title: discussion.title, author, about: { kind: 'person', person } }
        : undefined;
    };
    const commentRef = (id: string): CommentRef | undefined => {
      const comment: CommentRefRow | undefined = commentById.get(id);
      if (!comment) return undefined;
      // A thread under a spoiler review stays behind its shield: no text in a notification either.
      const excerpt = comment.spoiler ? null : excerptOf(comment.body);
      if (comment.review_id) {
        const review = reviewRef(comment.review_id);
        return review ? { id, excerpt, on: { kind: 'review', review } } : undefined;
      }
      if (comment.discussion_id) {
        const discussion = discussionRef(comment.discussion_id);
        return discussion ? { id, excerpt, on: { kind: 'discussion', discussion } } : undefined;
      }
      const list = comment.list_id ? listRef(comment.list_id) : undefined;
      return list ? { id, excerpt, on: { kind: 'list', list } } : undefined;
    };
    const activityRef = (id: string): ActivityRef | undefined => {
      const activity = activityById.get(id);
      if (!activity) return undefined;
      const work = activity.media_id ? (workById.get(activity.media_id) ?? null) : null;
      // A work that cannot be shown any more (merged, hidden) leaves the card out.
      return activity.media_id && !work ? undefined : { id, verb: activity.verb, media: work };
    };

    return rows.flatMap((row): Notification[] => {
      const actors = row.actor_ids
        .map((id) => users.get(id))
        .filter((user): user is UserSummary => user !== undefined);
      // A moderators' notice has no people behind it; every other kind needs one.
      if (actors.length === 0 && row.type !== 'moderation') return [];
      const common = {
        id: row.id,
        actors,
        actorCount: Math.max(row.actor_count, actors.length),
        at: new Date(row.bumped_at).toISOString(),
        read: row.read,
      };
      switch (row.type) {
        case 'follow':
        case 'follow_request':
        case 'follow_accepted':
          return [{ ...common, type: row.type }];
        case 'review_like': {
          const review = reviewRef(row.entity_id);
          return review ? [{ ...common, type: row.type, review }] : [];
        }
        case 'list_like':
        case 'list_save': {
          const list = listRef(row.entity_id);
          return list ? [{ ...common, type: row.type, list }] : [];
        }
        case 'comment_like':
        case 'comment':
        case 'reply': {
          const comment = commentRef(row.entity_id);
          return comment ? [{ ...common, type: row.type, comment }] : [];
        }
        case 'activity_like': {
          const activity = activityRef(row.entity_id);
          return activity ? [{ ...common, type: row.type, activity }] : [];
        }
        case 'moderation': {
          const decision = decisionById.get(row.entity_id);
          return decision
            ? [
                {
                  ...common,
                  type: row.type,
                  action: decision.action,
                  category: decision.category,
                  message: decision.message,
                  until: decision.expires_at ? new Date(decision.expires_at).toISOString() : null,
                  subject: noticeSubject(decision),
                },
              ]
            : [];
        }
        case 'mention': {
          if (row.entity_type === 'review') {
            const review = reviewRef(row.entity_id);
            return review ? [{ ...common, type: row.type, in: { kind: 'review', review } }] : [];
          }
          if (row.entity_type === 'discussion') {
            const discussion = discussionRef(row.entity_id);
            return discussion
              ? [{ ...common, type: row.type, in: { kind: 'discussion', discussion } }]
              : [];
          }
          const comment = commentRef(row.entity_id);
          return comment ? [{ ...common, type: row.type, in: { kind: 'comment', comment } }] : [];
        }
      }
    });
  }

  async function unreadCount(viewerId: string): Promise<UnreadCount> {
    const n = await repo.unreadCount(db, viewerId, UNREAD_COUNT_CAP);
    return { count: Math.min(n, UNREAD_COUNT_CAP), capped: n > UNREAD_COUNT_CAP };
  }

  async function preferences(userId: string): Promise<NotificationPreferences> {
    const saved = new Map(
      (await repo.preferences(db, userId)).map((row) => [row.type, row.in_app]),
    );
    return {
      items: OPTIONAL_NOTIFICATION_TYPES.map((type) => ({ type, inApp: saved.get(type) ?? true })),
    };
  }

  return {
    /** The viewer's notifications, newest first. */
    async page(viewer: Viewer, query: NotificationsQuery): Promise<Page<Notification>> {
      const rows = await repo.page(db, {
        viewerId: viewer.userId,
        unreadOnly: query.unread,
        after: decodeNotificationCursor(query.cursor),
        limit: query.limit,
      });
      const slice = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => ({ at: row.bumped_at, id: row.id }),
      );
      return { items: await present(slice.items), nextCursor: slice.nextCursor };
    },

    unreadCount: (viewer: Viewer) => unreadCount(viewer.userId),

    /** Marks the viewer's own notifications read and returns the new badge. Idempotent. */
    async markRead(viewer: Viewer, body: NotificationsReadBody): Promise<UnreadCount> {
      await repo.markRead(
        db,
        viewer.userId,
        'ids' in body ? { ids: body.ids } : { upTo: body.upTo ?? null },
      );
      return unreadCount(viewer.userId);
    },

    preferences: (viewer: Viewer) => preferences(viewer.userId),

    /** Saves the types given; the others keep their setting. */
    async updatePreferences(
      viewer: Viewer,
      body: NotificationPreferencesUpdate,
    ): Promise<NotificationPreferences> {
      await repo.savePreferences(db, viewer.userId, body.items);
      return preferences(viewer.userId);
    },

    /** Nightly: retention, notifications whose subject is gone, repaired counters. */
    maintain: () => repo.maintain(db, { readDays: READ_RETENTION_DAYS, maxDays: MAX_AGE_DAYS }),

    /** Before accounts are erased: they leave other people's notifications. */
    releaseUsers: (userIds: string[], tx: DbExecutor) => repo.releaseUsers(tx, userIds),
  };
}

export type NotificationsService = ReturnType<typeof createNotificationsService>;
