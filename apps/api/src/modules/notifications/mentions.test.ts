import { MENTION_LIMIT } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { extractMentions, newMentions } from './mentions';

describe('extractMentions', () => {
  it('finds names, lowercased, once each, in order', () => {
    expect(extractMentions('hi @Ann_1, meet @bob and @ANN_1 again')).toEqual(['ann_1', 'bob']);
  });

  it('accepts names at the start, after punctuation and in brackets', () => {
    expect(extractMentions('@abc')).toEqual(['abc']);
    expect(extractMentions('(@abc) "@def" —@ghi, @jkl. @mno!')).toEqual([
      'abc',
      'def',
      'ghi',
      'jkl',
      'mno',
    ]);
    expect(extractMentions('line one\n@abc\n@def')).toEqual(['abc', 'def']);
  });

  it('ignores what only looks like a mention', () => {
    expect(extractMentions('write to ann@example.com')).toEqual([]);
    expect(extractMentions('https://example.social/@abc')).toEqual([]);
    expect(extractMentions('a@@abc @@abc')).toEqual([]);
    expect(extractMentions('@ab')).toEqual([]);
    expect(extractMentions('just an @ sign, or @')).toEqual([]);
    expect(extractMentions(`@${'a'.repeat(31)}`)).toEqual([]);
    expect(extractMentions('@abc@def')).toEqual([]);
  });

  it('accepts the longest name', () => {
    const name = 'a'.repeat(30);
    expect(extractMentions(`@${name}`)).toEqual([name]);
  });

  it(`stops at ${MENTION_LIMIT} names`, () => {
    const text = Array.from({ length: 25 }, (_, i) => `@user${i + 100}`).join(' ');
    const names = extractMentions(text);
    expect(names).toHaveLength(MENTION_LIMIT);
    expect(names[0]).toBe('user100');
  });

  it('is fast on hostile input', () => {
    const started = performance.now();
    extractMentions('@'.repeat(50_000));
    extractMentions(`${'a'.repeat(50_000)}@abc`);
    extractMentions(`@${'a_'.repeat(25_000)}`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('newMentions', () => {
  it('returns only the names an edit adds', () => {
    expect(newMentions('@abc @def @ghi', '@abc')).toEqual(['def', 'ghi']);
    expect(newMentions('@abc', '@abc @def')).toEqual([]);
    expect(newMentions('no names', '')).toEqual([]);
    expect(newMentions('@ABC', '@abc')).toEqual([]);
  });
});
