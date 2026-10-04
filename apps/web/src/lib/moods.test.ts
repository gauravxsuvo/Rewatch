import { MOODS } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  MOOD_HUE,
  MOODS_KINDS,
  appliesToLine,
  cannotVoteLine,
  fitBasis,
  fitWord,
  isMoodsKind,
  moodColours,
  moodHref,
  moodName,
  moodsHref,
} from './moods';

describe('moods and their colours', () => {
  it('has a hue for every mood, and no more', () => {
    expect(Object.keys(MOOD_HUE).sort()).toEqual(MOODS.map((mood) => mood.slug).sort());
    for (const hue of Object.values(MOOD_HUE)) {
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
    }
  });

  it('gives a mood three colours of one hue, and a neutral blue for an unknown one', () => {
    const colours = moodColours('cozy');
    expect(Object.keys(colours)).toEqual(['--mood-wash', '--mood-edge', '--mood-ink']);
    expect(colours['--mood-wash']).toContain(`hsl(${MOOD_HUE.cozy} `);
    expect(moodColours('nothing')['--mood-edge']).toContain('hsl(220 ');
  });

  it('names a mood by its slug', () => {
    expect(moodName('mind-bending')).toBe('Mind-bending');
    expect(moodName('nothing')).toBeNull();
  });
});

describe('links', () => {
  it('leads to the picker and to a mood, keeping only what is set', () => {
    expect(moodsHref()).toBe('/moods');
    expect(moodsHref('album')).toBe('/moods?kind=album');
    expect(moodHref('cozy')).toBe('/moods/cozy');
    expect(moodHref('cozy', { kind: 'anime' })).toBe('/moods/cozy?kind=anime');
    expect(moodHref('cozy', { kind: 'film', seen: 'show', offset: 24 })).toBe(
      '/moods/cozy?kind=film&seen=show&offset=24',
    );
    expect(moodHref('cozy', { offset: 0 })).toBe('/moods/cozy');
  });

  it('knows the kinds it narrows to', () => {
    expect(MOODS_KINDS.map((kind) => kind.value)).toEqual([
      undefined,
      'film',
      'series',
      'anime',
      'album',
    ]);
    expect(isMoodsKind('anime')).toBe(true);
    expect(isMoodsKind('book')).toBe(false);
    expect(isMoodsKind(undefined)).toBe(false);
  });
});

describe('wording', () => {
  it('says what a mood is for', () => {
    expect(appliesToLine(['film', 'series', 'album'])).toBe('films, series and albums');
    expect(appliesToLine(['album'])).toBe('albums');
    expect(appliesToLine(['film', 'series'])).toBe('films and series');
    expect(appliesToLine([])).toBe('');
  });

  it('puts a word on how strongly a work fits', () => {
    expect(fitWord(95)).toBe('Perfect fit');
    expect(fitWord(80)).toBe('Perfect fit');
    expect(fitWord(60)).toBe('Strong fit');
    expect(fitWord(50)).toBe('Good fit');
    expect(fitWord(36)).toBe('Fits');
  });

  it('says what a fit rests on', () => {
    expect(fitBasis(0)).toBe('From its genres');
    expect(fitBasis(1)).toBe('Tagged by 1 person');
    expect(fitBasis(7)).toBe('Tagged by 7 people');
  });

  it('explains why someone cannot tag a work, and says nothing otherwise', () => {
    expect(cannotVoteLine('not_seen')).toMatch(/Rate it/);
    expect(cannotVoteLine('signed_out')).toBeNull();
    expect(cannotVoteLine(null)).toBeNull();
  });
});
