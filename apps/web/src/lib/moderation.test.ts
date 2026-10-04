import {
  MODERATION_ACTIONS,
  REPORT_ENTITY_TYPES,
  REPORT_REASONS,
  type Notification,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { describe as describeNotification } from './notifications';
import {
  ACTION_LABEL,
  availableDecisions,
  describeDecision,
  MODERATED_PLACEHOLDER,
  noticeAdvice,
  noticeHeadline,
  outranks,
  reasonsFor,
  REASON_HINT,
  REASON_LABEL,
  safePath,
  suspensionEnd,
  suspensionLabel,
  SUSPENSION_CHOICES,
} from './moderation';

type Decision = Extract<Notification, { type: 'moderation' }>;

const decision = (overrides: Partial<Decision> = {}): Decision => ({
  id: 'n1',
  type: 'moderation',
  actors: [],
  actorCount: 0,
  at: '2026-10-04T10:00:00.000Z',
  read: false,
  action: 'hide',
  category: null,
  message: null,
  until: null,
  subject: { kind: 'review', label: 'Review of Dune', path: '/@ann/review/abc' },
  ...overrides,
});

describe('reasons', () => {
  it('have a label and a hint each', () => {
    for (const reason of REPORT_REASONS) {
      expect(REASON_LABEL[reason].length).toBeGreaterThan(3);
      expect(REASON_HINT[reason].length).toBeGreaterThan(3);
    }
  });

  it('offer spoilers for writing and impersonation for people only, and always "something else"', () => {
    expect(reasonsFor('review')).toContain('spoilers');
    expect(reasonsFor('comment')).toContain('spoilers');
    expect(reasonsFor('discussion')).toContain('spoilers');
    expect(reasonsFor('list')).not.toContain('spoilers');
    expect(reasonsFor('user')).not.toContain('spoilers');
    expect(reasonsFor('user')).toContain('impersonation');
    for (const type of ['review', 'comment', 'list', 'discussion'] as const) {
      expect(reasonsFor(type)).not.toContain('impersonation');
    }
    for (const type of REPORT_ENTITY_TYPES) expect(reasonsFor(type).at(-1)).toBe('other');
  });
});

describe('safePath', () => {
  it('lets through a path on this site', () => {
    expect(safePath('/@ann/review/abc')).toBe('/@ann/review/abc');
    expect(safePath('/@ann/lists/best-of#comment-x')).toBe('/@ann/lists/best-of#comment-x');
    expect(safePath('/settings/profile')).toBe('/settings/profile');
  });

  it('refuses anything that could lead elsewhere', () => {
    for (const bad of [
      null,
      undefined,
      '',
      'relative/path',
      '//evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '/\\evil.example',
      '/path\nwith-newline',
    ]) {
      expect(safePath(bad), String(bad)).toBeNull();
    }
  });
});

describe('what an author reads on their own moderated thing', () => {
  it('says whether it was hidden or removed, and what they can do', () => {
    expect(noticeHeadline({ state: 'hidden' }, 'review')).toBe(
      'Moderators hid this review. Only you can see it.',
    );
    expect(noticeHeadline({ state: 'removed' }, 'list')).toBe(
      'Moderators removed this list. Only you can see this notice.',
    );
    expect(noticeAdvice({ state: 'hidden' }, 'comment')).toContain('cannot edit');
    expect(noticeAdvice({ state: 'removed' }, 'comment')).toContain('no longer shown to you');
    expect(MODERATED_PLACEHOLDER).toMatch(/moderators/);
  });
});

describe('the words of a moderators’ notification', () => {
  it('names the thing and links to it', () => {
    expect(describeDecision(decision({ action: 'hide', message: 'Spoilers.' }))).toEqual({
      headline: 'Review of Dune was hidden by moderators',
      detail: 'Spoilers.',
      href: '/@ann/review/abc',
    });
    expect(describeDecision(decision({ action: 'remove' })).headline).toMatch(/removed/);
    expect(describeDecision(decision({ action: 'restore' })).headline).toMatch(/restored/);
  });

  it('falls back to the reason when the moderator wrote no words, and to the account page without a path', () => {
    expect(describeDecision(decision({ category: 'spam' })).detail).toBe('Spam or advertising');
    expect(describeDecision(decision({ subject: null })).href).toBe('/settings/account');
    // A path that is not on this site is never linked.
    expect(
      describeDecision(
        decision({ subject: { kind: 'review', label: 'x', path: '//evil.example' } }),
      ).href,
    ).toBe('/settings/account');
  });

  it('words the decisions about the account', () => {
    const base = { subject: null };
    expect(describeDecision(decision({ ...base, action: 'warn' })).headline).toMatch(/warning/);
    expect(
      describeDecision(decision({ ...base, action: 'suspend', until: '2026-11-12T00:00:00.000Z' }))
        .headline,
    ).toBe('Your account is suspended until 12 November 2026');
    expect(describeDecision(decision({ ...base, action: 'suspend' })).headline).toBe(
      'Your account is suspended',
    );
    expect(describeDecision(decision({ ...base, action: 'unsuspend' })).headline).toMatch(/ended/);
    expect(describeDecision(decision({ ...base, action: 'ban' })).headline).toMatch(/banned/);
    expect(describeDecision(decision({ ...base, action: 'unban' })).headline).toMatch(/restored/);
    expect(
      describeDecision(
        decision({
          action: 'scrub',
          subject: { kind: 'user', label: 'your profile', path: '/settings/profile' },
        }),
      ),
    ).toMatchObject({
      href: '/settings/profile',
      headline: 'Moderators cleared parts of your profile',
    });
  });

  it('is what the notification centre shows, with no people in it', () => {
    const described = describeNotification(decision({ action: 'hide', message: 'Spoilers.' }), {
      id: 'me',
      username: 'ann',
    });
    expect(described).toEqual({
      action: 'Review of Dune was hidden by moderators',
      subject: null,
      excerpt: 'Spoilers.',
      href: '/@ann/review/abc',
    });
  });
});

describe('what a moderator is offered', () => {
  const base = { openReports: false, role: 'moderator' as const };
  const actions = (input: Parameters<typeof availableDecisions>[0]) =>
    availableDecisions(input).map((choice) => choice.action);

  it('on visible content: hide or remove', () => {
    expect(actions({ ...base, entityType: 'review', state: 'visible' })).toEqual([
      'hide',
      'remove',
    ]);
  });

  it('on hidden content: restore or remove; on removed content: restore or hide instead', () => {
    expect(actions({ ...base, entityType: 'comment', state: 'hidden' })).toEqual([
      'restore',
      'remove',
    ]);
    expect(actions({ ...base, entityType: 'list', state: 'removed' })).toEqual(['restore', 'hide']);
  });

  it('adds dismissing only while reports are open, and nothing on what is deleted or gone', () => {
    expect(actions({ ...base, entityType: 'review', state: 'visible', openReports: true })).toEqual(
      ['hide', 'remove', 'dismiss'],
    );
    expect(actions({ ...base, entityType: 'review', state: 'deleted' })).toEqual([]);
    expect(actions({ ...base, entityType: 'review', state: 'gone' })).toEqual([]);
    // A case whose thing was deleted can still be closed.
    expect(actions({ ...base, entityType: 'review', state: 'deleted', openReports: true })).toEqual(
      ['dismiss'],
    );
  });

  it('asks that the person be told why for the heavier decisions', () => {
    const remove = availableDecisions({ ...base, entityType: 'review', state: 'visible' }).find(
      (choice) => choice.action === 'remove',
    )!;
    expect(remove).toMatchObject({ needsMessage: true, severe: true });
    const hide = availableDecisions({ ...base, entityType: 'review', state: 'visible' }).find(
      (choice) => choice.action === 'hide',
    )!;
    expect(hide).toMatchObject({ needsMessage: false, severe: false });
  });

  describe('about a person', () => {
    const person = (
      status: 'active' | 'banned',
      role: 'user' | 'moderator' | 'admin',
      suspended = false,
    ) => ({
      status,
      role,
      suspended,
    });

    it('a moderator can warn, suspend and clear a profile, not ban', () => {
      expect(
        actions({
          ...base,
          entityType: 'user',
          state: 'visible',
          person: person('active', 'user'),
        }),
      ).toEqual(['warn', 'suspend', 'scrub']);
    });

    it('offers lifting a suspension only while there is one', () => {
      expect(
        actions({
          ...base,
          entityType: 'user',
          state: 'visible',
          person: person('active', 'user', true),
        }),
      ).toEqual(['warn', 'suspend', 'scrub', 'unsuspend']);
    });

    it('an admin can also ban, and unban a banned account (and nothing else on it)', () => {
      const admin = {
        ...base,
        role: 'admin' as const,
        entityType: 'user' as const,
        state: 'visible' as const,
      };
      expect(actions({ ...admin, person: person('active', 'user') })).toEqual([
        'warn',
        'suspend',
        'scrub',
        'ban',
      ]);
      expect(actions({ ...admin, person: person('banned', 'user') })).toEqual(['unban']);
    });

    it('offers nothing against someone of the same or higher rank, but still lets reports be dismissed', () => {
      for (const [actor, target] of [
        ['moderator', 'moderator'],
        ['moderator', 'admin'],
        ['admin', 'admin'],
      ] as const) {
        const input = {
          entityType: 'user' as const,
          state: 'visible' as const,
          role: actor,
          person: person('active', target),
        };
        expect(actions({ ...input, openReports: false }), `${actor} on ${target}`).toEqual([]);
        expect(actions({ ...input, openReports: true }), `${actor} on ${target}`).toEqual([
          'dismiss',
        ]);
      }
      expect(outranks('admin', 'moderator')).toBe(true);
      expect(outranks('moderator', 'user')).toBe(true);
      expect(outranks('moderator', 'moderator')).toBe(false);
    });
  });
});

describe('suspensions', () => {
  it('can be picked for a few set lengths, each with a label', () => {
    expect([...SUSPENSION_CHOICES]).toEqual([1, 3, 7, 14, 30, 90, 365]);
    expect(SUSPENSION_CHOICES.map(suspensionLabel)).toEqual([
      '1 day',
      '3 days',
      '1 week',
      '2 weeks',
      '30 days',
      '3 months',
      '1 year',
    ]);
  });

  it('end that many days from now, as a moment', () => {
    const now = Date.parse('2026-10-04T12:00:00.000Z');
    expect(suspensionEnd(7, now)).toBe('2026-10-11T12:00:00.000Z');
    expect(suspensionEnd(365, now)).toBe('2027-10-04T12:00:00.000Z');
  });
});

describe('the log’s words', () => {
  it('has one for every decision', () => {
    for (const action of MODERATION_ACTIONS) expect(ACTION_LABEL[action].length).toBeGreaterThan(2);
  });
});
