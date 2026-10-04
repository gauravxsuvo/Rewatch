import type { Settings } from '@rewatch/contracts';

/** The viewer's `showSpoilers` setting; anonymous viewers have the default. */
export type SpoilerPreference = Settings['showSpoilers'];

export const DEFAULT_SPOILER_PREFERENCE: SpoilerPreference = 'progress';

export interface ShieldInput {
  containsSpoilers: boolean;
  /** Authors always read their own words. */
  isAuthor: boolean;
  preference: SpoilerPreference;
  /** The viewer has got through everything the review spoils (see `coveredTargets`). */
  covered: boolean;
  /** The viewer asked to read it anyway. */
  revealed: boolean;
}

/**
 * Is the text withheld from this viewer? A review without spoilers never is.
 * Otherwise: `always` shows everything, `never` shields every spoiler review
 * (until the viewer asks), `progress` shields it unless the viewer has got
 * through what it spoils.
 */
export function isShielded({
  containsSpoilers,
  isAuthor,
  preference,
  covered,
  revealed,
}: ShieldInput): boolean {
  if (!containsSpoilers || isAuthor || revealed || preference === 'always') return false;
  if (preference === 'never') return true;
  return !covered;
}

/** Does the shield decision need the viewer's progress? Saves the lookup when it cannot matter. */
export function needsProgress(input: Omit<ShieldInput, 'covered'>): boolean {
  return (
    input.containsSpoilers && !input.isAuthor && !input.revealed && input.preference === 'progress'
  );
}
