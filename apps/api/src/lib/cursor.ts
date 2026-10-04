import { badRequest } from './errors';

/**
 * Opaque keyset-pagination cursors.
 *
 * A cursor is the sort key of the last item on a page, encoded as base64url JSON.
 * Clients treat it as opaque; the server validates its shape on decode so a
 * tampered cursor is a 400, never a SQL error.
 */
export type CursorValue = string | number | boolean | null;
export type CursorPayload = Record<string, CursorValue>;

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Decodes a cursor and checks that it carries exactly the expected keys with
 * primitive values. `parse` lets callers further validate/convert values.
 */
export function decodeCursor<T>(
  cursor: string,
  keys: readonly string[],
  parse: (payload: CursorPayload) => T,
): T {
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw badRequest('Invalid cursor');
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw badRequest('Invalid cursor');
  }
  const record = payload as Record<string, unknown>;
  const actualKeys = Object.keys(record);
  if (actualKeys.length !== keys.length || !keys.every((key) => key in record)) {
    throw badRequest('Invalid cursor');
  }
  for (const key of keys) {
    const value = record[key];
    if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) {
      throw badRequest('Invalid cursor');
    }
  }
  try {
    return parse(record as CursorPayload);
  } catch {
    throw badRequest('Invalid cursor');
  }
}

/**
 * Builds a page from `limit + 1` fetched rows: the extra row only signals that
 * another page exists and is not returned.
 */
export function toPage<Row, Item>(
  rows: Row[],
  limit: number,
  toItem: (row: Row) => Item,
  toCursor: (row: Row) => CursorPayload,
): { items: Item[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows.at(-1);
  return {
    items: pageRows.map(toItem),
    nextCursor: hasMore && last !== undefined ? encodeCursor(toCursor(last)) : null,
  };
}
