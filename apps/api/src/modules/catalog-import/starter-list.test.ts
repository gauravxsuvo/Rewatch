import { describe, expect, it } from 'vitest';
import { STARTER_ALBUMS, STARTER_WORKS } from './starter';

describe('the starter list', () => {
  it('names each work once', () => {
    const keys = STARTER_WORKS.map((work) => `${work.provider}:${work.kind}:${work.externalId}`);
    const repeated = keys.filter((key, index) => keys.indexOf(key) !== index);
    expect(repeated).toEqual([]);
  });

  it('names each album once', () => {
    const keys = STARTER_ALBUMS.map(([title, artist]) => `${title}|${artist}`.toLowerCase());
    const repeated = keys.filter((key, index) => keys.indexOf(key) !== index);
    expect(repeated).toEqual([]);
  });

  it('gives every work a label to report it by', () => {
    expect(STARTER_WORKS.filter((work) => work.label.trim() === '')).toEqual([]);
    expect(STARTER_WORKS.filter((work) => !/^\d+$/.test(work.externalId))).toEqual([]);
  });

  it('is big enough that a new site does not open nearly empty', () => {
    const films = STARTER_WORKS.filter((work) => work.kind === 'film').length;
    const series = STARTER_WORKS.filter((work) => work.kind === 'series').length;
    expect(films).toBeGreaterThanOrEqual(100);
    expect(series).toBeGreaterThanOrEqual(60);
    expect(STARTER_ALBUMS.length).toBeGreaterThanOrEqual(40);
  });
});
