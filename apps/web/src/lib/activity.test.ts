import type { Activity, ActivityItem, MediaSummary } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  activityPhrase,
  activityQuery,
  additionNoun,
  consumedVerb,
  likeTarget,
  parseFilters,
} from './activity';

const media = (kind: MediaSummary['kind']): MediaSummary => ({ kind }) as MediaSummary;
const item = (kind: MediaSummary['kind'] | 'person'): ActivityItem =>
  kind === 'person'
    ? { media: null, person: { id: 'p' } as ActivityItem['person'] }
    : { media: media(kind), person: null };

const base = {
  id: 'a',
  actor: { id: 'u', username: 'ada', displayName: null, avatarUrl: null },
  at: '2026-01-01T00:00:00.000Z',
  likeCount: 0,
  likedByMe: false,
};
const cast = (activity: Record<string, unknown>) => ({ ...base, ...activity }) as Activity;

describe('parseFilters', () => {
  it('reads a known type and kind', () => {
    expect(parseFilters({ type: 'reviews', kind: 'album' })).toEqual({
      type: 'reviews',
      kind: 'album',
    });
  });

  it('ignores anything else, and takes the first of repeated values', () => {
    expect(parseFilters({ type: 'everything', kind: 'podcast' })).toEqual({});
    expect(parseFilters({ type: ['logs', 'lists'] })).toEqual({ type: 'logs' });
    expect(parseFilters({})).toEqual({});
  });
});

describe('activityQuery', () => {
  it('carries the filters, the page size and the cursor', () => {
    expect(activityQuery({})).toBe('limit=20');
    expect(activityQuery({ type: 'logs', kind: 'film' }, { limit: 10, cursor: 'abc' })).toBe(
      'type=logs&kind=film&limit=10&cursor=abc',
    );
  });
});

describe('wording', () => {
  it('uses "listened to" for music and "watched" for the rest', () => {
    expect(consumedVerb('album')).toBe('listened to');
    expect(consumedVerb('track')).toBe('listened to');
    expect(consumedVerb('film')).toBe('watched');
    expect(consumedVerb('episode')).toBe('watched');
  });

  it('names what was added when it is all of one kind', () => {
    expect(additionNoun([item('album'), item('album')], 12)).toBe('albums');
    expect(additionNoun([item('film')], 1)).toBe('film');
    expect(additionNoun([item('series'), item('series')], 2)).toBe('series');
    expect(additionNoun([item('person'), item('person')], 3)).toBe('people');
    expect(additionNoun([item('person')], 1)).toBe('person');
    expect(additionNoun([item('film'), item('album')], 2)).toBe('works');
    expect(additionNoun([item('film'), item('person')], 2)).toBe('works');
  });

  it('says what each kind of activity is', () => {
    expect(activityPhrase(cast({ verb: 'logged', entry: { media: media('film') } }))).toBe(
      'watched',
    );
    expect(activityPhrase(cast({ verb: 'logged', entry: { media: media('track') } }))).toBe(
      'listened to',
    );
    expect(activityPhrase(cast({ verb: 'rated' }))).toBe('rated');
    expect(activityPhrase(cast({ verb: 'reviewed' }))).toBe('reviewed');
    expect(activityPhrase(cast({ verb: 'created_list' }))).toBe('created a list');
    expect(
      activityPhrase(cast({ verb: 'added_to_list', count: 1200, items: [item('album')] })),
    ).toBe('added 1,200 albums to');
    expect(activityPhrase(cast({ verb: 'favourited', category: 'artist' }))).toBe(
      'updated their favourite artists',
    );
    expect(activityPhrase(cast({ verb: 'followed' }))).toBe('followed');
  });
});

describe('likeTarget', () => {
  it('likes the review or the list where there is one, the activity otherwise', () => {
    expect(likeTarget(cast({ verb: 'reviewed' }))).toBe('review');
    expect(likeTarget(cast({ verb: 'created_list' }))).toBe('list');
    expect(likeTarget(cast({ verb: 'added_to_list' }))).toBe('list');
    for (const verb of ['logged', 'rated', 'favourited', 'followed']) {
      expect(likeTarget(cast({ verb }))).toBe('activity');
    }
  });
});
