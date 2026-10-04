import type { MergeCounts } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { candidateLine, collisionNotes, mergeSummary, movedRows } from './catalog-admin';

const ZERO: MergeCounts = {
  trackers: 0,
  diaryEntries: 0,
  backlogItems: 0,
  favourites: 0,
  reviews: 0,
  discussions: 0,
  listItems: 0,
  activities: 0,
  credits: 0,
  matchedChildren: 0,
  movedChildren: 0,
  reviewCollisions: 0,
  trackerCollisions: 0,
  listCollisions: 0,
};

describe('the merge tool’s wording', () => {
  it('lists only what moves', () => {
    expect(movedRows(ZERO)).toEqual([]);
    expect(movedRows({ ...ZERO, trackers: 12, reviews: 1, movedChildren: 3 })).toEqual([
      { label: 'People who rated, logged or liked it', value: 12 },
      { label: 'Reviews', value: 1 },
      { label: 'Seasons, episodes and tracks that move across', value: 3 },
    ]);
  });

  it('says what happens where two collide, in the singular and the plural', () => {
    expect(collisionNotes(ZERO)).toEqual([]);
    const notes = collisionNotes({
      ...ZERO,
      trackerCollisions: 1,
      reviewCollisions: 2,
      listCollisions: 1,
    });
    expect(notes).toHaveLength(3);
    expect(notes[0]).toMatch(/^1 person tracked both/);
    expect(notes[1]).toMatch(/^2 people reviewed both.*deleted/);
    expect(notes[2]).toMatch(/^1 list holds both/);
    expect(collisionNotes({ ...ZERO, listCollisions: 4 })[0]).toMatch(/^4 lists hold both/);
  });

  it('summarises a past merge for the log', () => {
    expect(mergeSummary({})).toBe('nothing to move');
    expect(mergeSummary({ trackers: 1200, reviews: 3, credits: 9 })).toBe(
      '1,200 tracked · 3 reviews · 9 credits',
    );
  });

  it('describes a work and a person', () => {
    const work = candidateLine({
      entity: 'media',
      media: {
        id: 'm1',
        kind: 'film',
        title: 'Arrival',
        releaseDate: null,
        releaseYear: 2016,
        posterUrl: null,
        position: null,
        byline: 'Denis Villeneuve',
        address: { kind: 'film', slug: 'arrival', path: [] },
      },
    });
    expect(work).toEqual({
      id: 'm1',
      title: 'Arrival',
      detail: 'Film · 2016 · Denis Villeneuve',
      href: '/film/arrival',
    });
    const artist = candidateLine({
      entity: 'person',
      person: {
        id: 'p1',
        kind: 'group',
        slug: 'radiohead',
        name: 'Radiohead',
        imageUrl: null,
        domain: 'music',
      },
    });
    expect(artist).toMatchObject({ title: 'Radiohead', href: '/artist/radiohead' });
  });
});
