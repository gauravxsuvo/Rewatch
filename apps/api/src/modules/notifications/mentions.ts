import { MENTION_LIMIT } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { VISIBLE_USER } from '../social/repository';

/**
 * `@name` where the `@` starts a word: not inside an address (`ann@example.com`)
 * or a link (`…/@ann`), and the name is not a longer word. Usernames are
 * `[a-z0-9_]{3,30}`; people type them in any case.
 */
const MENTION = /(?<![\w@/.])@([A-Za-z0-9_]{3,30})(?![\w@])/g;

/** The distinct usernames a text mentions, lowercase, in order, at most `MENTION_LIMIT`. */
export function extractMentions(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(MENTION)) {
    const name = match[1]!.toLowerCase();
    if (!names.includes(name)) names.push(name);
    if (names.length === MENTION_LIMIT) break;
  }
  return names;
}

/** The mentions in `text` that `before` did not already make (an edit tells only the people it adds). */
export function newMentions(text: string, before: string): string[] {
  const already = new Set(extractMentions(before));
  return extractMentions(text).filter((name) => !already.has(name));
}

/** The accounts these usernames belong to, except the author's own and those that are gone. */
export async function resolveMentions(
  db: DbExecutor,
  usernames: string[],
  authorId: string,
): Promise<string[]> {
  if (usernames.length === 0) return [];
  const result = await db.execute<{ id: string }>(sql`
    SELECT u.id FROM users u
    WHERE u.username = ANY(${sql.param(usernames)}::text[]) AND u.id <> ${authorId}::uuid
      AND ${VISIBLE_USER}
  `);
  return result.rows.map((row) => row.id);
}
