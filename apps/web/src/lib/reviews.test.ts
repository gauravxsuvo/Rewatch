import type { MediaSummary } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { excerpt, plural, replyPrefix, reviewHref, spoilerScope } from './reviews';

const media = (kind: MediaSummary['kind'], path: number[], title = 'Part'): MediaSummary => ({
  id: '00000000-0000-7000-8000-000000000001',
  kind,
  title,
  releaseDate: null,
  releaseYear: null,
  posterUrl: null,
  position: path.at(-1) ?? null,
  byline: null,
  address: { kind: 'series', slug: 'severance', path },
});

describe('reviewHref', () => {
  it('lives under the author’s profile', () => {
    expect(reviewHref('ada', 'abc')).toBe('/@ada/review/abc');
  });
});

describe('spoilerScope', () => {
  it('names the whole work when nothing narrower is set', () => {
    expect(spoilerScope(null, { kind: 'film' })).toBe('the whole film');
    expect(spoilerScope(null, { kind: 'series' })).toBe('the whole series');
    expect(spoilerScope(null, { kind: 'album' })).toBe('the whole album');
  });

  it('reads episodes as S2E4 and seasons by number', () => {
    expect(spoilerScope(media('episode', [2, 4]), { kind: 'series' })).toBe('through S2E4');
    expect(spoilerScope(media('season', [3]), { kind: 'series' })).toBe('through season 3');
  });

  it('calls season 0 the specials', () => {
    expect(spoilerScope(media('episode', [0, 2]), { kind: 'series' })).toBe('through special 2');
    expect(spoilerScope(media('season', [0]), { kind: 'series' })).toBe('through the specials');
  });
});

describe('excerpt', () => {
  it('leaves short text alone', () => {
    expect(excerpt('Short and sweet.', 100)).toEqual({
      text: 'Short and sweet.',
      truncated: false,
    });
  });

  it('cuts long text at a word boundary and says so', () => {
    const result = excerpt('one two three four five six seven eight nine ten', 24);
    expect(result.truncated).toBe(true);
    expect(result.text).toBe('one two three four five…');
  });

  it('cuts a single huge word hard', () => {
    const result = excerpt('x'.repeat(50), 10);
    expect(result).toEqual({ text: `${'x'.repeat(10)}…`, truncated: true });
  });
});

describe('plural and replyPrefix', () => {
  it('counts', () => {
    expect(plural(1, 'reply', 'replies')).toBe('1 reply');
    expect(plural(3, 'reply', 'replies')).toBe('3 replies');
    expect(plural(1200, 'like')).toBe('1,200 likes');
  });

  it('mentions the person being answered', () => {
    expect(replyPrefix('ada')).toBe('@ada ');
  });
});
