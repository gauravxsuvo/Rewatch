import { evenKeys, keyBetween, MAX_KEY_LENGTH } from './fractional-index';

/**
 * Where an item goes in a user-ordered collection (the backlog, a list): next
 * to neighbours that are already in it (`after` and/or `before`, by id), or at
 * an end (`to`). Nothing at all means "the end".
 */
export type Placement = { after?: string; before?: string; to?: 'first' | 'last' };

/** What the placement logic needs to know about a collection's order keys. */
export interface OrderStore {
  /** How error messages call the collection ("your backlog", "this list"). */
  readonly name: string;
  /** The order key of an item of the collection, or undefined if it is not in it. */
  keyOf(id: string): Promise<string | undefined>;
  /** The smallest / largest key, ignoring one item (the one being moved). */
  edgeKey(edge: 'first' | 'last', exclude?: string): Promise<string | null>;
  /** The nearest key above (`next`) or below (`previous`) `key`, ignoring one item. */
  neighbourKey(key: string, side: 'next' | 'previous', exclude?: string): Promise<string | null>;
  /** Gives every item a fresh, evenly spaced key (keeping the order). */
  renumber(keys: (count: number) => string[]): Promise<void>;
}

/**
 * A key for the slot a placement asks for. `exclude` is the item being moved:
 * it does not count as a neighbour of itself. `fail` builds the error for a
 * placement that makes no sense (an unknown or mis-ordered neighbour).
 */
async function placementKey(
  store: OrderStore,
  placement: Placement,
  exclude: string | undefined,
  fail: (message: string) => Error,
): Promise<string> {
  if (placement.to === 'first') {
    return keyBetween(null, await store.edgeKey('first', exclude));
  }
  if (placement.to === 'last' || (!placement.after && !placement.before)) {
    return keyBetween(await store.edgeKey('last', exclude), null);
  }
  const neighbour = async (id: string) => {
    const key = id === exclude ? undefined : await store.keyOf(id);
    if (key === undefined) throw fail(`Place it next to an item that is in ${store.name}`);
    return key;
  };
  let lower = placement.after ? await neighbour(placement.after) : null;
  let upper = placement.before ? await neighbour(placement.before) : null;
  if (lower !== null && upper === null) {
    upper = await store.neighbourKey(lower, 'next', exclude);
  } else if (upper !== null && lower === null) {
    lower = await store.neighbourKey(upper, 'previous', exclude);
  }
  if (lower !== null && upper !== null && lower >= upper) {
    throw fail(`"after" must come before "before" in ${store.name}`);
  }
  return keyBetween(lower, upper);
}

/** Like `placementKey`, but renumbers the collection first if keys have grown too long. */
export async function slotKey(
  store: OrderStore,
  placement: Placement,
  exclude: string | undefined,
  fail: (message: string) => Error,
): Promise<string> {
  const key = await placementKey(store, placement, exclude, fail);
  if (key.length <= MAX_KEY_LENGTH) return key;
  await store.renumber(evenKeys);
  return placementKey(store, placement, exclude, fail);
}
