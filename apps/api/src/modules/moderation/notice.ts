import type { ModerationNotice, ModerationState, ReportEntityType } from '@rewatch/contracts';
import type { NoticeRow } from './repository';

/**
 * What a moderators' decision was about, as the person it concerns is told: in
 * words and as a path on the site. Decisions about the account itself have no
 * subject; a scrubbed profile is theirs to fix.
 */
export function noticeSubject(action: {
  action: string;
  entity_type: ReportEntityType;
  subject: { label: string; path: string | null };
}): { kind: ReportEntityType; label: string; path: string | null } | null {
  if (action.entity_type !== 'user') {
    return { kind: action.entity_type, label: action.subject.label, path: action.subject.path };
  }
  return action.action === 'scrub'
    ? { kind: 'user', label: 'your profile', path: '/settings/profile' }
    : null;
}

/**
 * The notice an author reads on their own moderated review, comment or list
 * (`null` while it is visible). `others` hides what the moderators wrote: a
 * placeholder shown to other people says only that it was moderated.
 */
export function noticeOf(
  state: ModerationState,
  notice: NoticeRow | undefined,
  options: { others?: boolean } = {},
): ModerationNotice | null {
  if (state === 'visible') return null;
  return {
    state,
    category: options.others ? null : (notice?.category ?? null),
    message: options.others ? null : (notice?.message ?? null),
    at: new Date(notice?.at ?? Date.now()).toISOString(),
  };
}
