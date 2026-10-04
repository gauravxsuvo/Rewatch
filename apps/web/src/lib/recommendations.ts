import type {
  Recommendation,
  RecommendationFeedback,
  RecommendationReason,
  RelationType,
  StatsCategory,
} from '@rewatch/contracts';
import { mediaHref } from '@/lib/media';
import { joinWords, traitHref } from '@/lib/taste';

/**
 * Pure helpers for the For You page (wording, links, filters), kept apart from the components
 * so the rules are unit-tested.
 */

export const forYouHref = (kind?: StatsCategory) => (kind ? `/for-you?kind=${kind}` : '/for-you');

/** The kinds a page of picks can be narrowed to, in the order of the chips. */
export const PICK_KINDS: ReadonlyArray<{ value: StatsCategory | undefined; label: string }> = [
  { value: undefined, label: 'Everything' },
  { value: 'film', label: 'Films' },
  { value: 'series', label: 'Series' },
  { value: 'anime', label: 'Anime' },
  { value: 'album', label: 'Albums' },
];

export const isPersonal = (item: Pick<Recommendation, 'sources'>) =>
  !item.sources.includes('popular');

/** What a person can say about a pick, how it is labelled, and what they are told once they have. */
export const FEEDBACK_ACTIONS: ReadonlyArray<{
  value: RecommendationFeedback;
  label: string;
  hint: string;
}> = [
  { value: 'not_interested', label: 'Not for me', hint: 'It will not be picked for you again.' },
  { value: 'already_seen', label: 'Seen it', hint: 'Rate it to tell Rewatch what you thought.' },
  { value: 'dismissed', label: 'Hide', hint: 'It will not be picked for you again.' },
];

export const feedbackLabel = (feedback: RecommendationFeedback): string =>
  FEEDBACK_ACTIONS.find((action) => action.value === feedback)?.label ?? feedback;

export function feedbackHint(feedback: RecommendationFeedback): string {
  return FEEDBACK_ACTIONS.find((action) => action.value === feedback)?.hint ?? '';
}

/** Out of 5, as a person says it: `5`, `4.5`. */
const stars = (rating: number) =>
  `${Number.isInteger(rating / 20) ? rating / 20 : (rating / 20).toFixed(1)}★`;

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** What a work that is `relation` of something they loved is called, for each direction. */
const RELATION_PHRASE: Record<RelationType, { pickIs: string; lovedIs: string }> = {
  sequel_of: { pickIs: 'A sequel to', lovedIs: 'Comes before' },
  prequel_of: { pickIs: 'A prequel to', lovedIs: 'Comes after' },
  remake_of: { pickIs: 'A remake of', lovedIs: 'The original of' },
  adaptation_of: { pickIs: 'An adaptation of', lovedIs: 'The source of' },
  spin_off_of: { pickIs: 'A spin-off of', lovedIs: 'Where a spin-off began:' },
  soundtrack_of: { pickIs: 'The soundtrack of', lovedIs: 'The film behind the soundtrack' },
  appears_on: { pickIs: 'On the same release as', lovedIs: 'On the same release as' },
  version_of: { pickIs: 'Another version of', lovedIs: 'Another version of' },
  related: { pickIs: 'Related to', lovedIs: 'Related to' },
};

/** The figures behind a trait, as a tail: "(12 of your titles, 4.3 on average)". */
function figures(works: number, average: number | null): string {
  const titles = `${works} of your ${plural(works, 'title', 'titles')}`;
  return `(${average === null ? titles : `${titles}, ${average.toFixed(1)} on average`})`;
}

const TRAIT_LEAD = {
  genre: 'Because you watch',
  format: 'Because you watch',
  decade: 'From the',
  director: 'Directed by',
  creator: 'Created by',
  actor: 'With',
  artist: 'By',
  kind: 'Because you watch',
} as const;

/** One reason, as a line of text and where it leads (null where it leads nowhere). */
export function describeReason(reason: RecommendationReason): {
  text: string;
  href: string | null;
} {
  switch (reason.type) {
    case 'trait': {
      const { trait } = reason;
      const name = trait.type === 'decade' ? `${trait.label}, an era you return to` : trait.label;
      return {
        text: `${TRAIT_LEAD[trait.type]} ${name} ${figures(trait.works, trait.average)}`,
        href: traitHref(trait),
      };
    }
    case 'related': {
      const phrase = RELATION_PHRASE[reason.relation] ?? RELATION_PHRASE.related;
      const lead = reason.role === 'pick_is' ? phrase.pickIs : phrase.lovedIs;
      const how =
        reason.rating === null ? 'which you liked' : `which you rated ${stars(reason.rating)}`;
      return {
        text: `${lead} ${reason.media.title}, ${how}`,
        href: mediaHref(reason.media.address),
      };
    }
    case 'neighbours':
      return {
        text:
          reason.count === 1
            ? 'Loved by someone with your taste'
            : `Loved by ${reason.count} people with your taste`,
        href: '/people',
      };
    case 'following': {
      const names = reason.sample.map((user) => user.displayName ?? `@${user.username}`);
      const others = reason.count - names.length;
      if (names.length === 0) {
        return {
          text: `Loved by ${reason.count} ${plural(reason.count, 'person', 'people')} you follow`,
          href: null,
        };
      }
      const tail =
        others > 0 ? ` and ${others} ${plural(others, 'other', 'others')} you follow` : '';
      return {
        text: others > 0 ? `Loved by ${names.join(', ')}${tail}` : `Loved by ${joinWords(names)}`,
        href: null,
      };
    }
    case 'popular':
      return {
        text:
          reason.average !== null && reason.ratings > 0
            ? `Rated ${reason.average.toFixed(1)} by ${reason.ratings.toLocaleString('en')} ${plural(reason.ratings, 'person', 'people')}`
            : 'From the Rewatch catalog',
        href: null,
      };
  }
}

/** What to tell someone who has too few titles for picks. */
export function notReadyMessage(titles: number, need: number): string {
  const left = Math.max(0, need - titles);
  return left === 0
    ? 'Rate, log or mark watched a few more titles and Rewatch can start picking for you.'
    : `Rate, log or mark watched ${left} more ${plural(left, 'title', 'titles')} and Rewatch can start picking for you. You have ${titles} of ${need}.`;
}

/** Where a pick is on the page: "5 picks for you" / "No picks yet". */
export function picksSummary(personal: number): string {
  if (personal === 0) return 'No picks for you yet';
  return `${personal} ${plural(personal, 'pick', 'picks')} for you`;
}
