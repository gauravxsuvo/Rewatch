import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface CardFont {
  name: string;
  data: Buffer;
  weight: 400 | 500;
  style: 'normal' | 'italic';
}

const file = (name: string) => readFile(join(process.cwd(), 'assets', 'fonts', name));

let loaded: Promise<CardFont[]> | null = null;

/** The typefaces the pictures are drawn in, read from disk once, when the first one is asked for. */
export const cardFonts = (): Promise<CardFont[]> =>
  (loaded ??= Promise.all([
    file('inter-latin-400-normal.woff'),
    file('inter-latin-500-normal.woff'),
    file('newsreader-latin-400-normal.woff'),
    file('newsreader-latin-400-italic.woff'),
  ]).then(([inter, interMedium, serif, serifItalic]) => [
    { name: 'Inter', data: inter, weight: 400, style: 'normal' },
    { name: 'Inter', data: interMedium, weight: 500, style: 'normal' },
    { name: 'Newsreader', data: serif, weight: 400, style: 'normal' },
    { name: 'Newsreader', data: serifItalic, weight: 400, style: 'italic' },
  ]));
