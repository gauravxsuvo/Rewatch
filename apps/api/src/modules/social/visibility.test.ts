import { describe, expect, it } from 'vitest';
import { canView, effectiveVisibility, type Audience } from './visibility';

const AUDIENCES: Audience[] = ['self', 'follower', 'other', 'anonymous'];

describe('canView', () => {
  it.each([
    ['public', ['self', 'follower', 'other', 'anonymous']],
    ['followers', ['self', 'follower']],
    ['private', ['self']],
  ] as const)('%s is visible to %j', (visibility, allowed) => {
    expect(AUDIENCES.filter((audience) => canView(audience, visibility))).toEqual(allowed);
  });
});

describe('effectiveVisibility', () => {
  it('caps public sections of private accounts at followers', () => {
    expect(effectiveVisibility('public', true)).toBe('followers');
    expect(effectiveVisibility('public', false)).toBe('public');
    expect(effectiveVisibility('private', true)).toBe('private');
    expect(effectiveVisibility('followers', true)).toBe('followers');
  });
});
