import type {
  MediaSummary,
  RecommendationReason,
  TasteTrait,
  UserSummary,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  FEEDBACK_ACTIONS,
  PICK_KINDS,
  describeReason,
  feedbackHint,
  feedbackLabel,
  forYouHref,
  isPersonal,
  notReadyMessage,
  picksSummary,
} from './recommendations';

const trait = (overrides: Partial<TasteTrait> = {}): TasteTrait => ({
  type: 'genre',
  key: '13',
  label: 'Science Fiction',
  slug: 'science-fiction',
  domain: null,
  imageUrl: null,
  strength: 100,
  works: 12,
  average: 4.25,
  ...overrides,
});

const media = (title: string): MediaSummary => ({
  id: '0190d0a0-0000-7000-8000-000000000001',
  kind: 'film',
  title,
  releaseDate: null,
  releaseYear: 2016,
  posterUrl: null,
  position: null,
  byline: null,
  address: { kind: 'film', slug: 'arrival', path: [] },
});

const user = (username: string, displayName: string | null = null): UserSummary =>
  ({ id: username, username, displayName, avatarUrl: null }) as UserSummary;

const text = (reason: RecommendationReason) => describeReason(reason).text;

describe('forYouHref and the kinds', () => {
  it('leads to the page, narrowed to a kind when there is one', () => {
    expect(forYouHref()).toBe('/for-you');
    expect(forYouHref('anime')).toBe('/for-you?kind=anime');
  });

  it('offers everything first and each kind of work once', () => {
    expect(PICK_KINDS.map((kind) => kind.value)).toEqual([
      undefined,
      'film',
      'series',
      'anime',
      'album',
    ]);
    expect(new Set(PICK_KINDS.map((kind) => kind.label)).size).toBe(PICK_KINDS.length);
  });

  it('tells the picks made for a person from the filler', () => {
    expect(isPersonal({ sources: ['content', 'neighbours'] })).toBe(true);
    expect(isPersonal({ sources: ['popular'] })).toBe(false);
  });
});

describe('describeReason', () => {
  it('says why a genre was a reason, with the figures behind it', () => {
    expect(describeReason({ type: 'trait', trait: trait() })).toEqual({
      text: 'Because you watch Science Fiction (12 of your titles, 4.3 on average)',
      href: '/browse?genre=science-fiction',
    });
    expect(text({ type: 'trait', trait: trait({ works: 1, average: null }) })).toBe(
      'Because you watch Science Fiction (1 of your title)',
    );
  });

  it('names the person behind a work by what they did', () => {
    const person = (type: TasteTrait['type']) =>
      trait({
        type,
        label: 'Denis Villeneuve',
        slug: 'denis-villeneuve',
        domain: 'screen',
        works: 8,
        average: 4.5,
      });
    expect(text({ type: 'trait', trait: person('director') })).toBe(
      'Directed by Denis Villeneuve (8 of your titles, 4.5 on average)',
    );
    expect(text({ type: 'trait', trait: person('creator') })).toMatch(/^Created by /);
    expect(text({ type: 'trait', trait: person('actor') })).toMatch(/^With /);
    expect(text({ type: 'trait', trait: person('artist') })).toMatch(/^By /);
    expect(describeReason({ type: 'trait', trait: person('director') }).href).toBe(
      '/person/denis-villeneuve',
    );
  });

  it('says an era in words and leads nowhere for it', () => {
    const era = describeReason({
      type: 'trait',
      trait: trait({ type: 'decade', label: '2010s', slug: null, works: 9, average: 4 }),
    });
    expect(era.text).toBe(
      'From the 2010s, an era you return to (9 of your titles, 4.0 on average)',
    );
    expect(era.href).toBeNull();
  });

  it('says how a pick is related to what they loved, in both directions, with how they rated it', () => {
    const loved = media('Arrival');
    expect(
      describeReason({
        type: 'related',
        relation: 'sequel_of',
        role: 'pick_is',
        media: loved,
        rating: 100,
      }),
    ).toEqual({ text: 'A sequel to Arrival, which you rated 5★', href: '/film/arrival' });
    expect(
      text({ type: 'related', relation: 'sequel_of', role: 'loved_is', media: loved, rating: 90 }),
    ).toBe('Comes before Arrival, which you rated 4.5★');
    expect(
      text({ type: 'related', relation: 'remake_of', role: 'pick_is', media: loved, rating: null }),
    ).toBe('A remake of Arrival, which you liked');
    expect(
      text({
        type: 'related',
        relation: 'soundtrack_of',
        role: 'pick_is',
        media: loved,
        rating: 80,
      }),
    ).toBe('The soundtrack of Arrival, which you rated 4★');
    expect(
      text({ type: 'related', relation: 'related', role: 'loved_is', media: loved, rating: 80 }),
    ).toBe('Related to Arrival, which you rated 4★');
  });

  it('counts people with their taste, singular and plural', () => {
    expect(describeReason({ type: 'neighbours', count: 1 })).toEqual({
      text: 'Loved by someone with your taste',
      href: '/people',
    });
    expect(text({ type: 'neighbours', count: 4 })).toBe('Loved by 4 people with your taste');
  });

  it('names the people they follow who loved it, and how many others', () => {
    expect(text({ type: 'following', count: 1, sample: [user('ada')] })).toBe('Loved by @ada');
    expect(text({ type: 'following', count: 2, sample: [user('ada'), user('bo', 'Bo B.')] })).toBe(
      'Loved by @ada and Bo B.',
    );
    expect(
      text({ type: 'following', count: 5, sample: [user('ada'), user('bo'), user('cy')] }),
    ).toBe('Loved by @ada, @bo, @cy and 2 others you follow');
    expect(
      text({ type: 'following', count: 4, sample: [user('ada'), user('bo'), user('cy')] }),
    ).toBe('Loved by @ada, @bo, @cy and 1 other you follow');
    expect(text({ type: 'following', count: 3, sample: [] })).toBe('Loved by 3 people you follow');
    expect(text({ type: 'following', count: 1, sample: [] })).toBe('Loved by 1 person you follow');
  });

  it('says how well something is rated when there is nothing personal to say', () => {
    expect(text({ type: 'popular', average: 4.44, ratings: 1234 })).toBe(
      'Rated 4.4 by 1,234 people',
    );
    expect(text({ type: 'popular', average: 5, ratings: 1 })).toBe('Rated 5.0 by 1 person');
    expect(text({ type: 'popular', average: null, ratings: 0 })).toBe('From the Rewatch catalog');
  });
});

describe('feedback', () => {
  it('offers the three answers with a label and a hint each', () => {
    expect(FEEDBACK_ACTIONS.map((action) => action.value)).toEqual([
      'not_interested',
      'already_seen',
      'dismissed',
    ]);
    expect(feedbackLabel('already_seen')).toBe('Seen it');
    expect(feedbackLabel('not_interested')).toBe('Not for me');
    expect(feedbackLabel('dismissed')).toBe('Hide');
    expect(feedbackHint('already_seen')).toMatch(/Rate it/);
    for (const action of FEEDBACK_ACTIONS) expect(action.hint.length).toBeGreaterThan(5);
  });
});

describe('what the page says about itself', () => {
  it('tells someone with too few titles how many more they need', () => {
    expect(notReadyMessage(0, 5)).toBe(
      'Rate, log or mark watched 5 more titles and Rewatch can start picking for you. You have 0 of 5.',
    );
    expect(notReadyMessage(4, 5)).toMatch(/1 more title and/);
    expect(notReadyMessage(5, 5)).toMatch(/a few more titles/);
  });

  it('counts the picks', () => {
    expect(picksSummary(0)).toBe('No picks for you yet');
    expect(picksSummary(1)).toBe('1 pick for you');
    expect(picksSummary(24)).toBe('24 picks for you');
  });
});
