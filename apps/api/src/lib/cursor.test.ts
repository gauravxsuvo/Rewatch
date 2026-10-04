import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, toPage } from './cursor';
import { AppError } from './errors';

const parseIdCursor = (payload: Record<string, unknown>) => {
  if (typeof payload.id !== 'string') throw new Error('bad id');
  return { id: payload.id };
};

describe('cursor encoding', () => {
  it('round-trips a payload', () => {
    const cursor = encodeCursor({ id: 'abc', score: 4.5 });
    expect(decodeCursor(cursor, ['id', 'score'], (p) => p)).toEqual({ id: 'abc', score: 4.5 });
  });

  it('produces url-safe output', () => {
    expect(encodeCursor({ id: '???>>>' })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['not base64 json', 'not-a-cursor'],
    ['array payload', Buffer.from('[1,2]').toString('base64url')],
    ['missing key', encodeCursor({ other: 'x' })],
    ['extra key', encodeCursor({ id: 'x', extra: 1 })],
    ['nested object', Buffer.from(JSON.stringify({ id: { $gt: '' } })).toString('base64url')],
    ['wrong value type for parser', encodeCursor({ id: 42 })],
  ])('rejects %s with a 400', (_label, cursor) => {
    try {
      decodeCursor(cursor, ['id'], parseIdCursor);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(400);
      expect((error as AppError).code).toBe('bad_request');
    }
  });
});

describe('toPage', () => {
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('returns a next cursor when more rows exist', () => {
    const page = toPage(
      rows,
      2,
      (r) => r.id,
      (r) => ({ id: r.id }),
    );
    expect(page.items).toEqual(['a', 'b']);
    expect(decodeCursor(page.nextCursor!, ['id'], parseIdCursor)).toEqual({ id: 'b' });
  });

  it('returns null cursor on the last page', () => {
    expect(
      toPage(
        rows,
        3,
        (r) => r.id,
        (r) => ({ id: r.id }),
      ).nextCursor,
    ).toBeNull();
    expect(
      toPage(
        [],
        3,
        (r: { id: string }) => r.id,
        (r) => ({ id: r.id }),
      ),
    ).toEqual({
      items: [],
      nextCursor: null,
    });
  });
});
