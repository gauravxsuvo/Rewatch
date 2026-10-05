import { describe, expect, it } from 'vitest';
import {
  clampView,
  coverScale,
  CROP_TARGETS,
  encodeAttempts,
  MAX_ZOOM,
  megabytes,
  sourceRect,
  zoomTo,
} from './crop';

const photo = { width: 4000, height: 3000 };
const square = { width: 300, height: 300 };
const wide = { width: 600, height: 200 };

describe('crop maths', () => {
  it('covers the window with the smaller side of the photo', () => {
    expect(coverScale(photo, square)).toBeCloseTo(0.1); // 3000 px of height fill 300
    expect(coverScale(photo, wide)).toBeCloseTo(0.15); // 4000 px of width fill 600
  });

  it('starts centred: the window shows the middle of the photo', () => {
    const rect = sourceRect({ zoom: 1, x: 0, y: 0 }, photo, square);
    expect(rect.width).toBeCloseTo(3000);
    expect(rect.height).toBeCloseTo(3000);
    expect(rect.x).toBeCloseTo(500);
    expect(rect.y).toBeCloseTo(0);
  });

  it('shows less of the photo as it zooms in', () => {
    const rect = sourceRect({ zoom: 2, x: 0, y: 0 }, photo, square);
    expect(rect.width).toBeCloseTo(1500);
    expect(rect.x).toBeCloseTo(1250);
    expect(rect.y).toBeCloseTo(750);
  });

  it('moves the visible part the opposite way to a drag', () => {
    // Dragging the photo 30 px right reveals what was to its left.
    const centred = sourceRect({ zoom: 1, x: 0, y: 0 }, photo, square);
    const dragged = sourceRect({ zoom: 1, x: 30, y: 0 }, photo, square);
    expect(dragged.x).toBeCloseTo(centred.x - 300);
  });

  it('never lets the window leave the photo', () => {
    // At zoom 1 a 4:3 photo can only slide sideways inside a square window.
    const stuck = clampView({ zoom: 1, x: 999, y: 999 }, photo, square);
    expect(stuck.y).toBe(0);
    expect(stuck.x).toBeCloseTo(50); // (4000 * 0.1 - 300) / 2
    const zoomed = clampView({ zoom: 2, x: -9999, y: 9999 }, photo, square);
    expect(zoomed.x).toBeCloseTo(-250); // (4000 * 0.2 - 300) / 2
    expect(zoomed.y).toBeCloseTo(150);
    // And the rectangle read from a clamped view is always inside the photo.
    const rect = sourceRect(zoomed, photo, square);
    expect(rect.x).toBeGreaterThanOrEqual(-1e-6);
    expect(rect.y).toBeGreaterThanOrEqual(-1e-6);
    expect(rect.x + rect.width).toBeLessThanOrEqual(photo.width + 1e-6);
    expect(rect.y + rect.height).toBeLessThanOrEqual(photo.height + 1e-6);
  });

  it('keeps the zoom between 1 and the maximum', () => {
    expect(clampView({ zoom: 0.2, x: 0, y: 0 }, photo, square).zoom).toBe(1);
    expect(clampView({ zoom: 99, x: 0, y: 0 }, photo, square).zoom).toBe(MAX_ZOOM);
  });

  it('zooms about the middle of the window', () => {
    const before = { zoom: 2, x: 40, y: -20 };
    const after = zoomTo(before, 3, photo, square);
    expect(after).toEqual({ zoom: 3, x: 60, y: -30 });
    // Zooming out to 1 pulls the offset back inside what a square window allows.
    expect(zoomTo(before, 1, photo, square).y).toBe(0);
  });

  it('crops a wide banner from the middle of a tall photo', () => {
    const tall = { width: 1000, height: 3000 };
    const rect = sourceRect({ zoom: 1, x: 0, y: 0 }, tall, wide);
    expect(rect.width).toBeCloseTo(1000);
    expect(rect.height).toBeCloseTo(1000 / 3);
    expect(rect.y).toBeCloseTo(1500 - 1000 / 6);
  });
});

describe('export plan', () => {
  it('tries the best quality first and shrinks only as a last resort', () => {
    const attempts = encodeAttempts();
    expect(attempts[0]).toEqual({ scale: 1, quality: 0.9 });
    expect(attempts.at(-1)!.scale).toBeLessThan(1);
    // Quality drops before the size does.
    expect(attempts.slice(0, 5).every((attempt) => attempt.scale === 1)).toBe(true);
  });

  it('matches the limits the API enforces', () => {
    expect(CROP_TARGETS.avatar).toMatchObject({ width: 512, height: 512, maxBytes: 1024 * 1024 });
    expect(CROP_TARGETS.banner).toMatchObject({
      width: 1500,
      height: 500,
      maxBytes: 2 * 1024 * 1024,
    });
  });

  it('writes the limits for people', () => {
    expect(megabytes(1024 * 1024)).toBe('1 MB');
    expect(megabytes(2 * 1024 * 1024)).toBe('2 MB');
  });
});
