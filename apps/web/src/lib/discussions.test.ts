import type { DiscussionSubject } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  aboutHref,
  aboutName,
  badgesOf,
  discussionHref,
  discussionReplyHref,
  HUB_KIND_LABEL,
  isHubKind,
  isSort,
  repliesLabel,
  replyBlocked,
  shieldNotice,
  SORT_HINT,
  SORT_LABEL,
  votesLabel,
} from './discussions';

const work = (kind: string, title: string, releaseYear: number | null, address: object) =>
  ({
    kind: 'media',
    media: { id: 'm1', kind, title, releaseYear, address },
  }) as unknown as DiscussionSubject;

const film = work('film', 'Dune', 2021, { kind: 'film', slug: 'dune-2021', path: [] });
const episode = work('episode', 'Pilot', 2008, { kind: 'series', slug: 'bb', path: [1, 1] });
const person = {
  kind: 'person',
  person: { id: 'p1', name: 'Denis Villeneuve', slug: 'denis-villeneuve', domain: 'screen' },
} as unknown as DiscussionSubject;
const artist = {
  kind: 'person',
  person: { id: 'p2', name: 'Radiohead', slug: 'radiohead', domain: 'music' },
} as unknown as DiscussionSubject;

describe('where discussions live', () => {
  it('links the page and a reply on it', () => {
    expect(discussionHref('abc')).toBe('/discussions/abc');
    expect(discussionReplyHref('abc', 'r1')).toBe('/discussions/abc#comment-r1');
  });

  it('links what a discussion is about', () => {
    expect(aboutHref(film)).toBe('/film/dune-2021');
    expect(aboutHref(episode)).toBe('/series/bb/season/1/episode/1');
    expect(aboutHref(person)).toBe('/person/denis-villeneuve');
    expect(aboutHref(artist)).toBe('/artist/radiohead');
  });
});

describe('what a discussion is about, in words', () => {
  it('gives a work its year, except where a year means little', () => {
    expect(aboutName(film)).toBe('Dune (2021)');
    expect(aboutName(episode)).toBe('Pilot');
    expect(aboutName(work('film', 'Untitled', null, {}))).toBe('Untitled');
  });

  it('names a person', () => {
    expect(aboutName(person)).toBe('Denis Villeneuve');
  });
});

describe('orders and kinds', () => {
  it('knows the three orders and the four kinds, and nothing else', () => {
    for (const value of ['active', 'new', 'top']) expect(isSort(value)).toBe(true);
    for (const value of ['hot', '', undefined]) expect(isSort(value)).toBe(false);
    for (const value of ['film', 'series', 'album', 'person']) expect(isHubKind(value)).toBe(true);
    for (const value of ['book', 'all', undefined]) expect(isHubKind(value)).toBe(false);
  });

  it('labels every order and kind', () => {
    expect(Object.values(SORT_LABEL)).toEqual(['Active', 'New', 'Top']);
    expect(Object.keys(SORT_HINT)).toEqual(Object.keys(SORT_LABEL));
    expect(HUB_KIND_LABEL.all).toBe('Everything');
    expect(HUB_KIND_LABEL.person).toBe('People');
  });
});

describe('counts', () => {
  it('pluralises replies and votes', () => {
    expect(repliesLabel(0)).toBe('0 replies');
    expect(repliesLabel(1)).toBe('1 reply');
    expect(repliesLabel(1_204)).toBe('1,204 replies');
    expect(votesLabel(1)).toBe('1 vote');
    expect(votesLabel(2)).toBe('2 votes');
  });
});

describe('badges', () => {
  it('lists pinned, closed and spoiler marks in that order', () => {
    expect(badgesOf({ pinned: false, locked: false, containsSpoilers: false })).toEqual([]);
    expect(badgesOf({ pinned: true, locked: true, containsSpoilers: true })).toEqual([
      'Pinned',
      'Closed',
      'Spoilers',
    ]);
    expect(badgesOf({ pinned: false, locked: false, containsSpoilers: true })).toEqual([
      'Spoilers',
    ]);
  });
});

describe('why replying is not on offer', () => {
  const open = { signedIn: true, locked: false, lockedByStaff: false, moderated: false };
  it('says nothing when it is', () => {
    expect(replyBlocked(open)).toBeNull();
  });

  it('asks the signed-out to log in', () => {
    expect(replyBlocked({ ...open, signedIn: false })).toBe('Log in to join the discussion.');
  });

  it('says who closed it', () => {
    expect(replyBlocked({ ...open, locked: true })).toMatch(/author closed/);
    expect(replyBlocked({ ...open, locked: true, lockedByStaff: true })).toMatch(
      /Moderators closed/,
    );
  });

  it('puts moderation before a lock', () => {
    expect(replyBlocked({ ...open, moderated: true, locked: true })).toMatch(/Moderators acted/);
  });
});

describe('the shield', () => {
  it('names the work it spoils', () => {
    expect(shieldNotice(film)).toContain('Dune');
    expect(shieldNotice(film)).toMatch(/replies/);
  });

  it('has a plain line when there is no work', () => {
    expect(shieldNotice(person)).toMatch(/give things away/);
  });
});
