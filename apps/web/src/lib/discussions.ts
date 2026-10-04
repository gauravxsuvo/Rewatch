import type {
  DiscussionHubKind,
  DiscussionSort,
  DiscussionSubject,
  DiscussionSummary,
} from '@rewatch/contracts';
import { mediaHref, personHref } from './media';
import { plural } from './reviews';

/**
 * Pure helpers for discussions (links, labels, wording), kept apart from the
 * components so the rules are unit-tested.
 */

/** URL of a discussion's page. */
export const discussionHref = (id: string): string => `/discussions/${id}`;

/** URL of a reply in a discussion: the page, scrolled to the reply. */
export const discussionReplyHref = (discussionId: string, commentId: string): string =>
  `${discussionHref(discussionId)}#comment-${commentId}`;

export const SORT_LABEL: Record<DiscussionSort, string> = {
  active: 'Active',
  new: 'New',
  top: 'Top',
};

/** What each order means, for the tooltip and the screen reader. */
export const SORT_HINT: Record<DiscussionSort, string> = {
  active: 'Latest reply first',
  new: 'Newest first',
  top: 'Most voted first',
};

export const HUB_KIND_LABEL: Record<DiscussionHubKind | 'all', string> = {
  all: 'Everything',
  film: 'Films',
  series: 'Series',
  album: 'Albums',
  person: 'People',
};

export const isSort = (value: string | undefined): value is DiscussionSort =>
  value === 'active' || value === 'new' || value === 'top';

export const isHubKind = (value: string | undefined): value is DiscussionHubKind =>
  value === 'film' || value === 'series' || value === 'album' || value === 'person';

/** What the discussion is about, in a few words: the title of the work (with its year), or the person's name. */
export function aboutName(subject: DiscussionSubject): string {
  if (subject.kind === 'person') return subject.person.name;
  const { title, releaseYear, kind } = subject.media;
  return releaseYear && kind !== 'episode' && kind !== 'season' && kind !== 'track'
    ? `${title} (${releaseYear})`
    : title;
}

/** Where the thing the discussion is about lives. */
export const aboutHref = (subject: DiscussionSubject): string =>
  subject.kind === 'person' ? personHref(subject.person) : mediaHref(subject.media.address);

/** "12 replies" / "1 reply". */
export const repliesLabel = (count: number): string => plural(count, 'reply', 'replies');

/** "3 votes" / "1 vote". */
export const votesLabel = (count: number): string => plural(count, 'vote');

/** The badges a discussion wears in a list, in the order they are shown. */
export function badgesOf(
  item: Pick<DiscussionSummary, 'pinned' | 'locked' | 'containsSpoilers'>,
): string[] {
  return [
    ...(item.pinned ? ['Pinned'] : []),
    ...(item.locked ? ['Closed'] : []),
    ...(item.containsSpoilers ? ['Spoilers'] : []),
  ];
}

/** Why replying is not on offer, in a sentence, or null when it is. */
export function replyBlocked(input: {
  signedIn: boolean;
  locked: boolean;
  lockedByStaff: boolean;
  moderated: boolean;
}): string | null {
  if (input.moderated) return 'Moderators acted on this discussion, so it takes no new replies.';
  if (input.locked) {
    return input.lockedByStaff
      ? 'Moderators closed this discussion to new replies.'
      : 'The author closed this discussion to new replies.';
  }
  return input.signedIn ? null : 'Log in to join the discussion.';
}

/** A line under a shielded discussion: what it spoils. */
export function shieldNotice(subject: DiscussionSubject): string {
  return subject.kind === 'media'
    ? `This discussion spoils ${subject.media.title}, and its text and replies are hidden until you have got that far.`
    : 'This discussion is hidden because it may give things away.';
}
