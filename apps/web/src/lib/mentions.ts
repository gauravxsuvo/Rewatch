/**
 * `@name` where the `@` starts a word: not inside an address (`ann@example.com`)
 * or a link (`…/@ann`), and the name is not a longer word. The same rule as the
 * API's, which is what decides who is notified; this only decides what is a link.
 */
const MENTION = /(?<![\w@/.])@([A-Za-z0-9_]{3,30})(?![\w@])/g;

export type TextPart = { text: string; mention?: undefined } | { text: string; mention: string };

/** A text cut into plain runs and `@name` mentions (the mention carries the lowercase username). */
export function splitMentions(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(MENTION)) {
    const start = match.index;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: match[0], mention: match[1]!.toLowerCase() });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
