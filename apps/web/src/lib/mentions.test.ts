import { describe, expect, it } from 'vitest';
import { splitMentions } from './mentions';

describe('splitMentions', () => {
  it('cuts a text into plain runs and mentions, keeping every character', () => {
    const text = 'Hi @Ann_1, meet @bob! Love @ann_1.';
    const parts = splitMentions(text);
    expect(parts.map((part) => part.text).join('')).toBe(text);
    expect(parts.filter((part) => part.mention).map((part) => part.mention)).toEqual([
      'ann_1',
      'bob',
      'ann_1',
    ]);
    expect(parts[1]).toEqual({ text: '@Ann_1', mention: 'ann_1' });
  });

  it('returns one plain run when there is nothing to link', () => {
    expect(splitMentions('no names here')).toEqual([{ text: 'no names here' }]);
    expect(splitMentions('')).toEqual([]);
  });

  it('handles a mention at either end', () => {
    expect(splitMentions('@abc')).toEqual([{ text: '@abc', mention: 'abc' }]);
    expect(splitMentions('x @abc')).toEqual([{ text: 'x ' }, { text: '@abc', mention: 'abc' }]);
    expect(splitMentions('@abc x')).toEqual([{ text: '@abc', mention: 'abc' }, { text: ' x' }]);
  });

  it('does not link addresses, links, short names or words that merely contain one', () => {
    for (const text of [
      'write to ann@example.com',
      'https://example.social/@abc',
      '@ab',
      '@abc@def',
      `@${'a'.repeat(31)}`,
    ]) {
      expect(
        splitMentions(text).filter((part) => part.mention),
        text,
      ).toEqual([]);
    }
  });

  it('keeps line breaks in the plain runs', () => {
    expect(splitMentions('one\n@abc\ntwo')).toEqual([
      { text: 'one\n' },
      { text: '@abc', mention: 'abc' },
      { text: '\ntwo' },
    ]);
  });
});
