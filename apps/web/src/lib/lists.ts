import {
  LIST_PREVIEW_SIZE,
  type LIST_VISIBILITIES,
  type ListItem,
  type MediaSummary,
} from '@rewatch/contracts';

/**
 * Pure helpers for lists (links, wording, reordering), kept apart from
 * components so the rules are unit-tested.
 */

export type ListVisibility = (typeof LIST_VISIBILITIES)[number];

/** URL of a list page: `/@ada/lists/best-of-2024`. */
export function listHref(username: string, slug: string): string {
  return `/@${username}/lists/${slug}`;
}

export const VISIBILITY_LABEL: Record<ListVisibility, { label: string; hint: string }> = {
  public: { label: 'Public', hint: 'Anyone can find it on your profile and on its works.' },
  unlisted: { label: 'Unlisted', hint: 'Anyone with the link can open it; it is not listed.' },
  private: { label: 'Private', hint: 'Only you can see it.' },
};

/** "1 item", "12 items". */
export function itemCountLabel(count: number): string {
  return `${count.toLocaleString('en')} ${count === 1 ? 'item' : 'items'}`;
}

/** What a client sends to put an item at index `to`. */
export type MoveBody = { after: string } | { to: 'first' };

/**
 * Moves `id` to index `to` of `order` (the ids as shown). Returns the new order
 * and the request that makes the server do the same — "after the item now above
 * it", or "first" — or null when nothing would change.
 */
export function placement(
  order: string[],
  id: string,
  to: number,
): { order: string[]; body: MoveBody } | null {
  const from = order.indexOf(id);
  if (from < 0 || to < 0 || to >= order.length || from === to) return null;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, id);
  const above = next[to - 1];
  return { order: next, body: above ? { after: above } : { to: 'first' } };
}

/** The index to drop at when an item is dragged onto another: before or after it. */
export function dropIndex(
  order: string[],
  dragged: string,
  target: string,
  after: boolean,
): number | null {
  const from = order.indexOf(dragged);
  const at = order.indexOf(target);
  if (from < 0 || at < 0 || dragged === target) return null;
  // The index once the dragged item has left its old place.
  const index = at + (after ? 1 : 0);
  return from < index ? index - 1 : index;
}

/** The id the page uses for an item's subject, for "is it already in the list?". */
export function subjectKey(item: Pick<ListItem, 'media' | 'person'>): string {
  return item.media ? `media:${item.media.id}` : `person:${item.person!.id}`;
}

/** The works a list's cover shows: the chosen cover first, then the first ones, as many as it fits. */
export function previewOf(items: Array<Pick<ListItem, 'media'>>, coverMediaId: string | null) {
  const works = items.flatMap((item) => (item.media ? [item.media] : []));
  const cover = works.find((work) => work.id === coverMediaId);
  const rest = cover ? works.filter((work) => work !== cover) : works;
  return [...(cover ? [cover] : []), ...rest].slice(0, LIST_PREVIEW_SIZE) as MediaSummary[];
}
