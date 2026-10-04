import {
  NOTIFICATION_TYPES,
  OPTIONAL_NOTIFICATION_TYPES,
  type Notification,
  type UserSummary,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  actorsPhrase,
  badgeLabel,
  bellLabel,
  commentHref,
  describe as describeNotification,
  PREFERENCE_GROUPS,
  PREFERENCE_TYPES,
  UNGROUPED_TYPES,
} from './notifications';

const user = (name: string, displayName: string | null = null): UserSummary => ({
  id: `id-${name}`,
  username: name,
  displayName,
  avatarUrl: null,
});
const ann = user('ann', 'Ann A.');
const bob = user('bob');
const cy = user('cy');
const me = { id: 'id-me', username: 'me' };
const iAm = user('me');

const film = { id: 'film', title: 'Dune' };
const review = (author: UserSummary) => ({
  id: 'review-1',
  author,
  media: film as never,
});
const list = (owner: UserSummary) => ({ id: 'list-1', slug: 'best-of', title: 'Best of', owner });

const base = {
  id: 'n1',
  actors: [ann],
  actorCount: 1,
  at: '2026-01-01T00:00:00.000Z',
  read: false,
};
const make = (item: Record<string, unknown>) => ({ ...base, ...item }) as unknown as Notification;

describe('actorsPhrase', () => {
  it('names one, two or three people', () => {
    expect(actorsPhrase([ann], 1)).toBe('Ann A.');
    expect(actorsPhrase([ann, bob], 2)).toBe('Ann A. and bob');
    expect(actorsPhrase([ann, bob, cy], 3)).toBe('Ann A., bob and cy');
  });

  it('names two and counts the rest', () => {
    expect(actorsPhrase([ann, bob, cy], 4)).toBe('Ann A., bob and 2 others');
    expect(actorsPhrase([ann, bob, cy], 5)).toBe('Ann A., bob and 3 others');
    expect(actorsPhrase([ann, bob, cy], 12_345)).toBe('Ann A., bob and 12,343 others');
  });

  it('counts people the viewer cannot see as others', () => {
    expect(actorsPhrase([ann], 2)).toBe('Ann A. and 1 other');
    expect(actorsPhrase([ann, bob], 3)).toBe('Ann A., bob and 1 other');
  });

  it('copes with nobody', () => {
    expect(actorsPhrase([], 0)).toBe('Someone');
  });
});

describe('the bell', () => {
  it('shows the number, or 99+', () => {
    expect(badgeLabel({ count: 4, capped: false })).toBe('4');
    expect(badgeLabel({ count: 99, capped: true })).toBe('99+');
  });

  it('says what it is for screen readers', () => {
    expect(bellLabel(null)).toBe('Notifications');
    expect(bellLabel({ count: 0, capped: false })).toBe('Notifications');
    expect(bellLabel({ count: 3, capped: false })).toBe('Notifications, 3 unread');
    expect(bellLabel({ count: 99, capped: true })).toBe('Notifications, 99+ unread');
  });
});

describe('describe', () => {
  it('follows: to the follower, or to your followers when there are several', () => {
    expect(describeNotification(make({ type: 'follow' }), me)).toMatchObject({
      action: 'followed you',
      subject: null,
      href: '/@ann',
    });
    expect(
      describeNotification(make({ type: 'follow', actors: [ann, bob], actorCount: 2 }), me).href,
    ).toBe('/@me/followers');
  });

  it('requests go to the place they are answered, and acceptance to the person', () => {
    expect(describeNotification(make({ type: 'follow_request' }), me)).toMatchObject({
      action: 'asked to follow you',
      href: '/settings/privacy#follow-requests',
    });
    expect(describeNotification(make({ type: 'follow_accepted' }), me)).toMatchObject({
      action: 'accepted your follow request',
      href: '/@ann',
    });
  });

  it('likes of a review and of a list point at them', () => {
    expect(
      describeNotification(make({ type: 'review_like', review: review(iAm) }), me),
    ).toMatchObject({
      action: 'liked your review of',
      subject: 'Dune',
      href: '/@me/review/review-1',
    });
    expect(describeNotification(make({ type: 'list_like', list: list(iAm) }), me)).toMatchObject({
      action: 'liked your list',
      subject: 'Best of',
      href: '/@me/lists/best-of',
    });
    expect(describeNotification(make({ type: 'list_save', list: list(iAm) }), me).action).toBe(
      'saved your list',
    );
  });

  it('comments say whose review or list, and where the comment is', () => {
    const own = make({
      type: 'comment',
      comment: { id: 'c1', excerpt: 'Nice', on: { kind: 'review', review: review(iAm) } },
    });
    expect(describeNotification(own, me)).toEqual({
      action: 'commented on your review of',
      subject: 'Dune',
      excerpt: 'Nice',
      href: '/@me/review/review-1#comment-c1',
    });
    const others = make({
      type: 'reply',
      comment: { id: 'c2', excerpt: null, on: { kind: 'list', list: list(bob) } },
    });
    expect(describeNotification(others, me)).toEqual({
      action: 'replied to your comment on bob’s list',
      subject: 'Best of',
      excerpt: null,
      href: '/@bob/lists/best-of#comment-c2',
    });
    expect(
      describeNotification(
        make({
          type: 'comment_like',
          comment: { id: 'c3', excerpt: 'Hi', on: { kind: 'review', review: review(ann) } },
        }),
        me,
      ).action,
    ).toBe('liked your comment on Ann A.’s review of');
  });

  it('mentions in a review or a comment', () => {
    expect(
      describeNotification(
        make({ type: 'mention', in: { kind: 'review', review: review(ann) } }),
        me,
      ),
    ).toMatchObject({
      action: 'mentioned you in their review of',
      subject: 'Dune',
      href: '/@ann/review/review-1',
    });
    expect(
      describeNotification(
        make({
          type: 'mention',
          in: {
            kind: 'comment',
            comment: { id: 'c4', excerpt: '@me look', on: { kind: 'list', list: list(iAm) } },
          },
        }),
        me,
      ),
    ).toMatchObject({
      action: 'mentioned you in a comment on your list',
      subject: 'Best of',
      excerpt: '@me look',
      href: '/@me/lists/best-of#comment-c4',
    });
  });

  it('replies in a discussion are replies, not comments, and link to the discussion', () => {
    const discussion = (author: UserSummary) => ({
      id: 'd1',
      title: 'Best scene?',
      author,
      about: { kind: 'media', media: film },
    });
    const on = (author: UserSummary) => ({ kind: 'discussion', discussion: discussion(author) });
    expect(
      describeNotification(
        make({ type: 'comment', comment: { id: 'c1', excerpt: 'The finale', on: on(iAm) } }),
        me,
      ),
    ).toEqual({
      action: 'replied in your discussion',
      subject: 'Best scene?',
      excerpt: 'The finale',
      href: '/discussions/d1#comment-c1',
    });
    expect(
      describeNotification(
        make({ type: 'reply', comment: { id: 'c2', excerpt: null, on: on(bob) } }),
        me,
      ),
    ).toMatchObject({
      action: 'replied to your reply in bob’s discussion',
      subject: 'Best scene?',
      href: '/discussions/d1#comment-c2',
    });
    expect(
      describeNotification(
        make({ type: 'comment_like', comment: { id: 'c3', excerpt: null, on: on(ann) } }),
        me,
      ).action,
    ).toBe('liked your reply in Ann A.’s discussion');
    expect(
      describeNotification(
        make({
          type: 'mention',
          in: { kind: 'comment', comment: { id: 'c4', excerpt: '@me', on: on(ann) } },
        }),
        me,
      ).action,
    ).toBe('mentioned you in a reply in Ann A.’s discussion');
    expect(commentHref({ id: 'c9', excerpt: null, on: on(ann) } as never)).toBe(
      '/discussions/d1#comment-c9',
    );
  });

  it('mentions in the discussion itself', () => {
    expect(
      describeNotification(
        make({
          type: 'mention',
          in: {
            kind: 'discussion',
            discussion: {
              id: 'd2',
              title: 'Thoughts?',
              author: ann,
              about: { kind: 'media', media: film },
            },
          },
        }),
        me,
      ),
    ).toEqual({
      action: 'mentioned you in the discussion',
      subject: 'Thoughts?',
      excerpt: null,
      href: '/discussions/d2',
    });
  });

  it('activity likes say what it was and go to your activity', () => {
    const like = (verb: string, media: unknown = film) =>
      describeNotification(make({ type: 'activity_like', activity: { id: 'a', verb, media } }), me);
    expect(like('logged')).toMatchObject({
      action: 'liked your log of',
      subject: 'Dune',
      href: '/@me/activity',
    });
    expect(like('rated').action).toBe('liked your rating of');
    expect(like('reviewed').action).toBe('liked your review of');
    expect(like('created_list', null)).toMatchObject({
      action: 'liked your new list',
      subject: null,
    });
    expect(like('added_to_list', null).subject).toBeNull();
    expect(like('favourited', null).action).toBe('liked your favourites');
    expect(like('followed', null).action).toBe('liked that you followed someone');
  });

  it('has an answer for every type', () => {
    expect(NOTIFICATION_TYPES).toHaveLength(12);
    expect(OPTIONAL_NOTIFICATION_TYPES).toHaveLength(11);
  });
});

describe('commentHref', () => {
  it('points at the comment on the review or list page', () => {
    expect(
      commentHref({ id: 'x', excerpt: null, on: { kind: 'review', review: review(bob) } }),
    ).toBe('/@bob/review/review-1#comment-x');
    expect(commentHref({ id: 'y', excerpt: null, on: { kind: 'list', list: list(bob) } })).toBe(
      '/@bob/lists/best-of#comment-y',
    );
  });
});

describe('the preference groups', () => {
  it('list every type exactly once', () => {
    expect([...PREFERENCE_TYPES].sort()).toEqual([...OPTIONAL_NOTIFICATION_TYPES].sort());
    expect(new Set(PREFERENCE_TYPES).size).toBe(PREFERENCE_TYPES.length);
    expect(UNGROUPED_TYPES).toEqual([]);
  });

  it('give every switch a label and a hint', () => {
    for (const group of PREFERENCE_GROUPS) {
      for (const entry of group.types) {
        expect(entry.label.length, entry.type).toBeGreaterThan(0);
        expect(entry.hint.length, entry.type).toBeGreaterThan(0);
      }
    }
  });
});
