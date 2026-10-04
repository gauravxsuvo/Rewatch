import { describe, expect, it } from 'vitest';
import { dropIndex, itemCountLabel, listHref, placement, previewOf, subjectKey } from './lists';

describe('listHref', () => {
  it('addresses a list by its owner and slug', () => {
    expect(listHref('ada', 'best-of-2024')).toBe('/@ada/lists/best-of-2024');
  });
});

describe('itemCountLabel', () => {
  it('counts', () => {
    expect(itemCountLabel(0)).toBe('0 items');
    expect(itemCountLabel(1)).toBe('1 item');
    expect(itemCountLabel(1200)).toBe('1,200 items');
  });
});

describe('placement', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('moves down and asks for "after the item now above"', () => {
    expect(placement(order, 'a', 2)).toEqual({ order: ['b', 'c', 'a', 'd'], body: { after: 'c' } });
    expect(placement(order, 'b', 3)).toEqual({ order: ['a', 'c', 'd', 'b'], body: { after: 'd' } });
  });

  it('moves up', () => {
    expect(placement(order, 'd', 1)).toEqual({ order: ['a', 'd', 'b', 'c'], body: { after: 'a' } });
  });

  it('asks for "first" at the top', () => {
    expect(placement(order, 'c', 0)).toEqual({
      order: ['c', 'a', 'b', 'd'],
      body: { to: 'first' },
    });
  });

  it('does nothing for no move, an unknown item or a place that does not exist', () => {
    expect(placement(order, 'b', 1)).toBeNull();
    expect(placement(order, 'z', 0)).toBeNull();
    expect(placement(order, 'a', -1)).toBeNull();
    expect(placement(order, 'a', 4)).toBeNull();
  });
});

describe('dropIndex', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('drops before or after the target, counting from the order without the dragged item', () => {
    expect(dropIndex(order, 'a', 'c', false)).toBe(1); // a before c → b a c d
    expect(dropIndex(order, 'a', 'c', true)).toBe(2); // a after c → b c a d
    expect(dropIndex(order, 'd', 'b', false)).toBe(1); // d before b → a d b c
    expect(dropIndex(order, 'd', 'b', true)).toBe(2);
  });

  it('agrees with placement', () => {
    const to = dropIndex(order, 'a', 'c', true)!;
    expect(placement(order, 'a', to)?.order).toEqual(['b', 'c', 'a', 'd']);
  });

  it('refuses dropping on itself or on something that is not there', () => {
    expect(dropIndex(order, 'a', 'a', true)).toBeNull();
    expect(dropIndex(order, 'a', 'z', true)).toBeNull();
    expect(dropIndex(order, 'z', 'a', true)).toBeNull();
  });
});

describe('subjectKey', () => {
  it('tells works and people with the same id apart', () => {
    const media = { id: 'x' } as never;
    const person = { id: 'x' } as never;
    expect(subjectKey({ media, person: null })).toBe('media:x');
    expect(subjectKey({ media: null, person })).toBe('person:x');
  });
});

describe('previewOf', () => {
  const work = (id: string) => ({ media: { id } as never });
  const person = { media: null };

  it('shows the first works, skipping people', () => {
    const items = [person, work('a'), work('b'), person, work('c'), work('d'), work('e')];
    expect(previewOf(items, null).map((w) => w.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('puts the chosen cover first', () => {
    const items = [work('a'), work('b'), work('c'), work('d'), work('e')];
    expect(previewOf(items, 'e').map((w) => w.id)).toEqual(['e', 'a', 'b', 'c']);
    expect(previewOf(items, 'b').map((w) => w.id)).toEqual(['b', 'a', 'c', 'd']);
  });

  it('ignores a cover that is not among the items', () => {
    expect(previewOf([work('a')], 'zzz').map((w) => w.id)).toEqual(['a']);
    expect(previewOf([], null)).toEqual([]);
  });
});
