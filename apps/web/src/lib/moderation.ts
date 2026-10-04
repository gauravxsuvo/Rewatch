import type {
  AccountStatus,
  EntityState,
  ModerationAction,
  ModerationNotice,
  Notification,
  ReportEntityType,
  ReportReason,
  UserRole,
} from '@rewatch/contracts';
import { formatDate } from './format';

/**
 * Wording and small rules for reporting and moderation, kept apart from the
 * components so they are unit-tested.
 */

export const REASON_LABEL: Record<ReportReason, string> = {
  spam: 'Spam or advertising',
  harassment: 'Harassment or bullying',
  hate: 'Hateful or abusive towards a group',
  spoilers: 'Spoilers that are not marked',
  sexual: 'Sexual content',
  violence: 'Violence or threats',
  impersonation: 'Pretending to be someone else',
  other: 'Something else',
};

export const REASON_HINT: Record<ReportReason, string> = {
  spam: 'Ads, scams, links to buy things, repeated posts.',
  harassment: 'Targeting, insulting or hounding a person.',
  hate: 'Attacks on people for who they are.',
  spoilers: 'Gives away a film, series or album without a spoiler mark.',
  sexual: 'Explicit or unwanted sexual material.',
  violence: 'Threats, glorifying violence or self-harm.',
  impersonation: 'Using someone else’s name, photo or identity.',
  other: 'Anything else that breaks the rules; say what in the details.',
};

/** What each kind of thing can be reported for: spoilers are about writing, impersonation about people. */
const REASONS: Record<ReportEntityType, ReportReason[]> = {
  review: ['spam', 'harassment', 'hate', 'spoilers', 'sexual', 'violence', 'other'],
  comment: ['spam', 'harassment', 'hate', 'spoilers', 'sexual', 'violence', 'other'],
  list: ['spam', 'harassment', 'hate', 'sexual', 'violence', 'other'],
  discussion: ['spam', 'harassment', 'hate', 'spoilers', 'sexual', 'violence', 'other'],
  user: ['spam', 'harassment', 'hate', 'sexual', 'violence', 'impersonation', 'other'],
};

export const reasonsFor = (type: ReportEntityType): ReportReason[] => REASONS[type];

/** What a thing is called to the person reporting it. */
export const NOUN: Record<ReportEntityType, string> = {
  review: 'review',
  comment: 'comment',
  list: 'list',
  discussion: 'discussion',
  user: 'profile',
};

/** The longest details a report can carry (the API's limit). */
export const REPORT_DETAILS_LIMIT = 2000;

/**
 * A path the API gave for a notice or a case, made safe to link to: a path on
 * this site, never another address (`//host`, `https:`, `\`).
 */
export function safePath(path: string | null | undefined): string | null {
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  for (const char of path) {
    if (char.charCodeAt(0) < 0x20) return null;
  }
  return path;
}

/** What the author reads on top of their own moderated review, comment, list or discussion. */
export function noticeHeadline(notice: Pick<ModerationNotice, 'state'>, noun: string): string {
  return notice.state === 'removed'
    ? `Moderators removed this ${noun}. Only you can see this notice.`
    : `Moderators hid this ${noun}. Only you can see it.`;
}

/** What they can do about it. */
export function noticeAdvice(notice: Pick<ModerationNotice, 'state'>, noun: string): string {
  return notice.state === 'removed'
    ? `The text is no longer shown to you either. You cannot edit this ${noun}, but you can delete it.`
    : `You cannot edit this ${noun} while it is hidden, but you can delete it.`;
}

/** What others see in place of a moderated comment that has replies. */
export const MODERATED_PLACEHOLDER = 'This comment was removed by moderators.';

/** The sentence of a moderators' notification, and the words under it. */
export function describeDecision(item: Extract<Notification, { type: 'moderation' }>): {
  headline: string;
  detail: string | null;
  href: string;
} {
  const what = item.subject?.label ?? 'Something of yours';
  const path = safePath(item.subject?.path);
  const reason = item.category ? REASON_LABEL[item.category] : null;
  const detail = item.message ?? reason;
  const until = item.until ? formatDate(item.until) : null;
  const account = '/settings/account';
  switch (item.action) {
    case 'hide':
      return { headline: `${what} was hidden by moderators`, detail, href: path ?? account };
    case 'remove':
      return { headline: `${what} was removed by moderators`, detail, href: path ?? account };
    case 'restore':
      return { headline: `${what} was restored by moderators`, detail, href: path ?? account };
    case 'warn':
      return { headline: 'You received a warning from the moderators', detail, href: account };
    case 'suspend':
      return {
        headline: until ? `Your account is suspended until ${until}` : 'Your account is suspended',
        detail,
        href: account,
      };
    case 'unsuspend':
      return { headline: 'Your suspension has ended', detail, href: account };
    case 'ban':
      return { headline: 'Your account was banned', detail, href: account };
    case 'unban':
      return { headline: 'Your account was restored', detail, href: account };
    case 'scrub':
      return {
        headline: 'Moderators cleared parts of your profile',
        detail,
        href: path ?? '/settings/profile',
      };
  }
}

/** Decisions as the moderators' log words them. */
export const ACTION_LABEL: Record<ModerationAction, string> = {
  hide: 'Hid',
  remove: 'Removed',
  restore: 'Restored',
  warn: 'Warned',
  suspend: 'Suspended',
  unsuspend: 'Lifted the suspension of',
  ban: 'Banned',
  unban: 'Unbanned',
  scrub: 'Cleared the profile of',
  dismiss: 'Dismissed the reports about',
};

/** The ends a moderator can pick for a suspension, in days. */
export const SUSPENSION_CHOICES = [1, 3, 7, 14, 30, 90, 365] as const;

const SUSPENSION_LABEL: Record<(typeof SUSPENSION_CHOICES)[number], string> = {
  1: '1 day',
  3: '3 days',
  7: '1 week',
  14: '2 weeks',
  30: '30 days',
  90: '3 months',
  365: '1 year',
};

export const suspensionLabel = (days: (typeof SUSPENSION_CHOICES)[number]): string =>
  SUSPENSION_LABEL[days];

/** When a suspension picked today for `days` days ends (a moment, as the API wants it). */
export const suspensionEnd = (days: number, now = Date.now()): string =>
  new Date(now + days * 86_400_000).toISOString();

// ── What a moderator can do ──────────────────────────────────────────────────

export interface DecisionChoice {
  action: ModerationAction;
  label: string;
  /** What choosing it does, in a line. */
  hint: string;
  /** The person must be told why. */
  needsMessage: boolean;
  /** A suspension needs an end. */
  needsEnd: boolean;
  /** Irreversible-looking or severe: shown in the danger colour. */
  severe: boolean;
}

const choice = (
  action: ModerationAction,
  label: string,
  hint: string,
  extra: Partial<Pick<DecisionChoice, 'needsMessage' | 'needsEnd' | 'severe'>> = {},
): DecisionChoice => ({
  action,
  label,
  hint,
  needsMessage: false,
  needsEnd: false,
  severe: false,
  ...extra,
});

const RANK: Record<UserRole, number> = { user: 0, moderator: 1, admin: 2 };

/** Can a person of role `actor` act on a person of role `target`? (The API decides too.) */
export const outranks = (actor: UserRole, target: UserRole): boolean => RANK[actor] > RANK[target];

/**
 * The decisions on offer for a thing, from where it stands and who is deciding.
 * The API makes the same rules binding; this keeps the page from offering what
 * would be refused.
 */
export function availableDecisions(input: {
  entityType: ReportEntityType;
  /** For content: where it stands. For a person: `visible` while the account exists. */
  state: EntityState;
  openReports: boolean;
  role: UserRole;
  /** For a person: their account's status and role. */
  person?: { status: AccountStatus; role: UserRole; suspended: boolean };
}): DecisionChoice[] {
  const { entityType, state, openReports, role, person } = input;
  const out: DecisionChoice[] = [];
  if (entityType === 'user') {
    if (state === 'gone') return [];
    if (!person || !outranks(role, person.role)) {
      return openReports
        ? [choice('dismiss', 'Dismiss the reports', 'Nothing to do about the profile.')]
        : [];
    }
    if (person.status !== 'banned') {
      out.push(choice('warn', 'Warn', 'Tell them, no other change.', { needsMessage: true }));
      out.push(
        choice('suspend', 'Suspend', 'They can read but not post, until a date.', {
          needsMessage: true,
          needsEnd: true,
          severe: true,
        }),
      );
      out.push(
        choice('scrub', 'Clear the profile', 'Remove the free text and both images.', {
          needsMessage: true,
        }),
      );
    }
    if (person.suspended)
      out.push(choice('unsuspend', 'Lift the suspension', 'They can post again.'));
    if (role === 'admin') {
      if (person.status === 'banned') {
        out.push(choice('unban', 'Unban', 'They can sign in again.'));
      } else {
        out.push(
          choice('ban', 'Ban', 'Ends every session; the account disappears from the site.', {
            needsMessage: true,
            severe: true,
          }),
        );
      }
    }
  } else if (state === 'visible') {
    out.push(choice('hide', 'Hide', 'Gone for everyone but its author, who sees a notice.'));
    out.push(
      choice('remove', 'Remove', 'As hidden, and the author cannot read the text either.', {
        needsMessage: true,
        severe: true,
      }),
    );
  } else if (state === 'hidden') {
    out.push(choice('restore', 'Restore', 'Visible to everyone again.'));
    out.push(
      choice('remove', 'Remove', 'The author cannot read the text either.', {
        needsMessage: true,
        severe: true,
      }),
    );
  } else if (state === 'removed') {
    out.push(choice('restore', 'Restore', 'Visible to everyone again.'));
    out.push(choice('hide', 'Hide instead', 'The author can read it again, with a notice.'));
  }
  if (openReports) {
    out.push(choice('dismiss', 'Dismiss the reports', 'Nothing breaks the rules; nobody is told.'));
  }
  return out;
}

/** A pill's words for where a thing stands. */
export const STATE_LABEL: Record<EntityState, string> = {
  visible: 'Visible',
  hidden: 'Hidden',
  removed: 'Removed',
  deleted: 'Deleted by its author',
  gone: 'Gone',
};

/** Where the admin pages for a thing and a person live. */
export const caseHref = (type: ReportEntityType, id: string): string =>
  `/admin/cases/${type}/${id}`;
export const adminUserHref = (id: string): string => `/admin/users/${id}`;
