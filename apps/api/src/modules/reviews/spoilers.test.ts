import { describe, expect, it } from 'vitest';
import { isShielded, needsProgress, type ShieldInput } from './spoilers';

const base: ShieldInput = {
  containsSpoilers: true,
  isAuthor: false,
  preference: 'progress',
  covered: false,
  revealed: false,
};

describe('isShielded', () => {
  it('never shields a review without spoilers', () => {
    for (const preference of ['never', 'progress', 'always'] as const) {
      expect(isShielded({ ...base, containsSpoilers: false, preference })).toBe(false);
    }
  });

  it('shields spoilers from someone who has not got through them', () => {
    expect(isShielded(base)).toBe(true);
  });

  it('lets a viewer who is through them read on (progress setting)', () => {
    expect(isShielded({ ...base, covered: true })).toBe(false);
  });

  it('"always" shows everything and "never" shields even a viewer who is through', () => {
    expect(isShielded({ ...base, preference: 'always' })).toBe(false);
    expect(isShielded({ ...base, preference: 'never', covered: true })).toBe(true);
  });

  it('never shields the author, and honours an explicit request to read', () => {
    expect(isShielded({ ...base, isAuthor: true, preference: 'never' })).toBe(false);
    expect(isShielded({ ...base, revealed: true, preference: 'never' })).toBe(false);
  });
});

describe('needsProgress', () => {
  it('only asks for the viewer progress when it can change the answer', () => {
    expect(needsProgress(base)).toBe(true);
    expect(needsProgress({ ...base, containsSpoilers: false })).toBe(false);
    expect(needsProgress({ ...base, isAuthor: true })).toBe(false);
    expect(needsProgress({ ...base, revealed: true })).toBe(false);
    expect(needsProgress({ ...base, preference: 'always' })).toBe(false);
    expect(needsProgress({ ...base, preference: 'never' })).toBe(false);
  });
});
