import {
  OPTIONAL_NOTIFICATION_TYPES,
  type CommentRef,
  type DiscussionRef,
  type ListRef,
  type Notification,
  type OptionalNotificationType,
  type ReviewRef,
  type UnreadCount,
  type UserSummary,
} from '@rewatch/contracts';
import { discussionHref } from './discussions';
import { listHref } from './lists';
import { describeDecision } from './moderation';
import { profileHref } from './media';
import { reviewHref } from './reviews';

/**
 * Pure helpers for the notification centre (who, what, where to), kept apart
 * from components so the wording rules are unit-tested.
 */

/** Who is looking: the links and the "your" / "Ann’s" wording depend on it. */
export interface NotificationViewer {
  id: string;
  username: string;
}

const nameOf = (user: UserSummary): string => user.displayName ?? user.username;

/**
 * Who a notification is from: "Ann", "Ann and Bob", "Ann, Bob and Cy",
 * "Ann, Bob and 3 others". The API names at most the latest three; the count is everyone.
 */
export function actorsPhrase(actors: UserSummary[], count: number): string {
  const names = actors.map(nameOf);
  const total = Math.max(count, names.length);
  if (names.length === 0) return 'Someone';
  if (total === 1) return names[0]!;
  if (total <= 3 && names.length === total) {
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  }
  const lead = names.slice(0, 2);
  const others = total - lead.length;
  return `${lead.join(', ')} and ${others.toLocaleString('en')} ${others === 1 ? 'other' : 'others'}`;
}

/** The badge: the number, or "99+". */
export function badgeLabel(unread: UnreadCount): string {
  return unread.capped ? `${unread.count}+` : String(unread.count);
}

/** What a screen reader hears for the bell. */
export function bellLabel(unread: UnreadCount | null): string {
  if (!unread || unread.count === 0) return 'Notifications';
  return `Notifications, ${badgeLabel(unread)} unread`;
}

/** "your" for the viewer's own things, "Ann’s" for someone else's. */
const possessive = (owner: UserSummary, viewer: NotificationViewer): string =>
  owner.id === viewer.id ? 'your' : `${nameOf(owner)}’s`;

/** The page of a thread, and the comment's place on it. */
export function commentHref(comment: CommentRef): string {
  const page =
    comment.on.kind === 'review'
      ? reviewHref(comment.on.review.author.username, comment.on.review.id)
      : comment.on.kind === 'discussion'
        ? discussionHref(comment.on.discussion.id)
        : listHref(comment.on.list.owner.username, comment.on.list.slug);
  return `${page}#comment-${comment.id}`;
}

/**
 * What a comment hangs under, worded for the viewer: "your review of" + "Dune". A reply in a
 * discussion is a "reply", not a "comment".
 */
function threadOf(
  on: CommentRef['on'],
  viewer: NotificationViewer,
): { phrase: string; subject: string; discussion: boolean } {
  if (on.kind === 'review') {
    return {
      phrase: `${possessive(on.review.author, viewer)} review of`,
      subject: on.review.media.title,
      discussion: false,
    };
  }
  if (on.kind === 'discussion') {
    return {
      phrase: `${possessive(on.discussion.author, viewer)} discussion`,
      subject: on.discussion.title,
      discussion: true,
    };
  }
  return {
    phrase: `${possessive(on.list.owner, viewer)} list`,
    subject: on.list.title,
    discussion: false,
  };
}

const reviewLink = (review: ReviewRef) => reviewHref(review.author.username, review.id);
const discussionLink = (discussion: DiscussionRef) => discussionHref(discussion.id);
const listLink = (list: ListRef) => listHref(list.owner.username, list.slug);

export interface Described {
  /** What was done, after the names: "liked your review of". */
  action: string;
  /** What it was done to, shown in bold after the action, or null. */
  subject: string | null;
  /** The start of the comment, for comments, replies and mentions. */
  excerpt: string | null;
  href: string;
}

/** The words and the link of a notification. */
export function describe(item: Notification, viewer: NotificationViewer): Described {
  const plain = (action: string, href: string): Described => ({
    action,
    subject: null,
    excerpt: null,
    href,
  });
  const first = item.actors[0];
  const person = first ? profileHref(first.username) : profileHref(viewer.username);
  switch (item.type) {
    case 'follow':
      return plain(
        'followed you',
        item.actorCount === 1 && first ? person : profileHref(viewer.username, 'followers'),
      );
    case 'follow_request':
      return plain('asked to follow you', '/settings/privacy#follow-requests');
    case 'follow_accepted':
      return plain('accepted your follow request', person);
    case 'review_like':
      return {
        action: 'liked your review of',
        subject: item.review.media.title,
        excerpt: null,
        href: reviewLink(item.review),
      };
    case 'list_like':
    case 'list_save':
      return {
        action: item.type === 'list_like' ? 'liked your list' : 'saved your list',
        subject: item.list.title,
        excerpt: null,
        href: listLink(item.list),
      };
    case 'comment_like': {
      const thread = threadOf(item.comment.on, viewer);
      return {
        action: thread.discussion
          ? `liked your reply in ${thread.phrase}`
          : `liked your comment on ${thread.phrase}`,
        subject: thread.subject,
        excerpt: item.comment.excerpt,
        href: commentHref(item.comment),
      };
    }
    case 'comment':
    case 'reply': {
      const thread = threadOf(item.comment.on, viewer);
      return {
        action: thread.discussion
          ? item.type === 'comment'
            ? `replied in ${thread.phrase}`
            : `replied to your reply in ${thread.phrase}`
          : item.type === 'comment'
            ? `commented on ${thread.phrase}`
            : `replied to your comment on ${thread.phrase}`,
        subject: thread.subject,
        excerpt: item.comment.excerpt,
        href: commentHref(item.comment),
      };
    }
    case 'moderation': {
      const decision = describeDecision(item);
      return {
        action: decision.headline,
        subject: null,
        excerpt: decision.detail,
        href: decision.href,
      };
    }
    case 'mention':
      if (item.in.kind === 'review') {
        return {
          action: 'mentioned you in their review of',
          subject: item.in.review.media.title,
          excerpt: null,
          href: reviewLink(item.in.review),
        };
      } else if (item.in.kind === 'discussion') {
        return {
          action: 'mentioned you in the discussion',
          subject: item.in.discussion.title,
          excerpt: null,
          href: discussionLink(item.in.discussion),
        };
      } else {
        const thread = threadOf(item.in.comment.on, viewer);
        return {
          action: thread.discussion
            ? `mentioned you in a reply in ${thread.phrase}`
            : `mentioned you in a comment on ${thread.phrase}`,
          subject: thread.subject,
          excerpt: item.in.comment.excerpt,
          href: commentHref(item.in.comment),
        };
      }
    case 'activity_like': {
      const { verb, media } = item.activity;
      const title = media?.title ?? null;
      const href = profileHref(viewer.username, 'activity');
      switch (verb) {
        case 'logged':
          return { action: 'liked your log of', subject: title, excerpt: null, href };
        case 'rated':
          return { action: 'liked your rating of', subject: title, excerpt: null, href };
        case 'reviewed':
          return { action: 'liked your review of', subject: title, excerpt: null, href };
        case 'created_list':
          return plain('liked your new list', href);
        case 'added_to_list':
          return plain('liked what you added to a list', href);
        case 'favourited':
          return plain('liked your favourites', href);
        case 'followed':
          return plain('liked that you followed someone', href);
      }
    }
  }
}

// ── Preferences ──────────────────────────────────────────────────────────────

export interface PreferenceGroup {
  title: string;
  types: Array<{ type: OptionalNotificationType; label: string; hint: string }>;
}

/** The switches, grouped; every type is in exactly one group. */
export const PREFERENCE_GROUPS: PreferenceGroup[] = [
  {
    title: 'People',
    types: [
      { type: 'follow', label: 'New followers', hint: 'Someone starts following you.' },
      {
        type: 'follow_request',
        label: 'Follow requests',
        hint: 'Someone asks to follow your private account.',
      },
      {
        type: 'follow_accepted',
        label: 'Accepted requests',
        hint: 'Someone accepts your request to follow them.',
      },
    ],
  },
  {
    title: 'Likes and saves',
    types: [
      {
        type: 'review_like',
        label: 'Likes on your reviews',
        hint: 'Someone likes a review you wrote.',
      },
      { type: 'list_like', label: 'Likes on your lists', hint: 'Someone likes a list you made.' },
      { type: 'list_save', label: 'Saves of your lists', hint: 'Someone saves a list you made.' },
      {
        type: 'comment_like',
        label: 'Likes on your comments',
        hint: 'Someone likes a comment you wrote.',
      },
      {
        type: 'activity_like',
        label: 'Likes on your activity',
        hint: 'Someone likes what you logged, rated or updated.',
      },
    ],
  },
  {
    title: 'Conversation',
    types: [
      {
        type: 'comment',
        label: 'Comments',
        hint: 'Someone comments on your review or list, or replies in your discussion.',
      },
      { type: 'reply', label: 'Replies', hint: 'Someone replies to your comment or your reply.' },
      {
        type: 'mention',
        label: 'Mentions',
        hint: 'Someone names you with @username in a review, a discussion or a comment.',
      },
    ],
  },
];

/** Every type, once (the page and the tests rely on it). */
export const PREFERENCE_TYPES: OptionalNotificationType[] = PREFERENCE_GROUPS.flatMap((group) =>
  group.types.map((entry) => entry.type),
);

/** The types the API knows that no group lists (always empty; the test pins it). */
export const UNGROUPED_TYPES = OPTIONAL_NOTIFICATION_TYPES.filter(
  (type) => !PREFERENCE_TYPES.includes(type),
);
