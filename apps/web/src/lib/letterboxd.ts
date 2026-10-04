import { IMPORT_ENTRIES_MAX, REVIEW_BODY_MAX, type ImportItem } from '@rewatch/contracts';

/**
 * Reading a Letterboxd export. Letterboxd gives a ZIP of CSV files (ratings, diary, reviews,
 * watched, watchlist, likes…); people may also pick the CSV files one by one. Everything happens
 * in the browser: the files are read here and only the films go to Rewatch, one row each.
 */

/** Rows of a CSV file as lists of cells (RFC 4180: quoted cells, doubled quotes, line breaks inside quotes). */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    if (row.some((value) => value !== '')) rows.push(row);
  }
  return rows;
}

export const FILE_KINDS = ['ratings', 'diary', 'reviews', 'watched', 'watchlist', 'likes'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const FILE_KIND_LABEL: Record<FileKind, string> = {
  ratings: 'Ratings',
  diary: 'Diary',
  reviews: 'Reviews',
  watched: 'Watched films',
  watchlist: 'Watchlist',
  likes: 'Liked films',
};

export interface LetterboxdFile {
  /** The file's name (with its folder, inside a ZIP). */
  name: string;
  /** What it holds; null when it is a list of films that could be any of three (the person says). */
  kind: FileKind | null;
  rows: Array<Record<string, string>>;
}

const norm = (value: string) => value.trim().toLowerCase();

/**
 * What a file is, from its columns, and (for the plain "Date, Name, Year, URI" ones) its name.
 * `undefined` means it is not a list of films at all (a profile, comments, a list…).
 */
export function classify(fileName: string, header: string[]): FileKind | null | undefined {
  const columns = new Set(header.map(norm));
  if (!columns.has('name') || !columns.has('year')) return undefined;
  if (columns.has('review')) return 'reviews';
  if (columns.has('watched date')) return 'diary';
  if (columns.has('rating')) return 'ratings';
  const name = norm(fileName);
  if (name.includes('watchlist')) return 'watchlist';
  if (name.includes('like')) return 'likes';
  if (name.includes('watched')) return 'watched';
  return null;
}

/** Reads one CSV file's text into a recognised file, or `null` when it is not a film list. */
export function readCsvFile(name: string, text: string): LetterboxdFile | null {
  const [header, ...body] = parseCsv(text);
  if (!header) return null;
  const kind = classify(name, header);
  if (kind === undefined) return null;
  const keys = header.map(norm);
  const rows = body.map((cells) =>
    Object.fromEntries(keys.map((key, index) => [key, (cells[index] ?? '').trim()])),
  );
  return { name, kind, rows };
}

/** The CSV files inside a Letterboxd ZIP (read lazily: the ZIP library is only loaded when needed). */
export async function readZip(buffer: ArrayBuffer): Promise<LetterboxdFile[]> {
  const { unzipSync, strFromU8 } = await import('fflate');
  const entries = unzipSync(new Uint8Array(buffer), {
    filter: (file) => /\.csv$/i.test(file.name) && file.originalSize < 40 * 1024 * 1024,
  });
  return Object.entries(entries).flatMap(([name, data]) => {
    const file = readCsvFile(name, strFromU8(data));
    return file ? [file] : [];
  });
}

/** Reads what a person picked: ZIPs and CSV files, in any mix. */
export async function readFiles(files: File[]): Promise<LetterboxdFile[]> {
  const found: LetterboxdFile[] = [];
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) found.push(...(await readZip(await file.arrayBuffer())));
    else if (/\.csv$/i.test(file.name)) {
      const read = readCsvFile(file.name, await file.text());
      if (read) found.push(read);
    }
  }
  return found;
}

export interface BuildOptions {
  reviews: boolean;
  watchlist: boolean;
  likes: boolean;
}

export interface BuildResult {
  items: ImportItem[];
  /** Films with something in each part of the history. */
  counts: Record<'ratings' | 'diary' | 'reviews' | 'watched' | 'watchlist' | 'likes', number>;
  /** Rows that could not be read (no title). */
  skipped: number;
}

type Draft = {
  name: string;
  year: number | null;
  rating?: number;
  watched?: boolean;
  liked?: boolean;
  watchlist?: boolean;
  watchlistedOn?: string;
  entries: Map<string, { date: string; rating?: number; rewatch?: boolean }>;
  review?: string;
};

/** "3.5" stars is 70: ratings are stored 10 to 100 (ADR-008). */
export function ratingOf(stars: string | undefined): number | undefined {
  if (!stars) return undefined;
  const value = Math.round(Number(stars) * 20);
  return Number.isFinite(value) && value >= 10 && value <= 100 && value % 10 === 0
    ? value
    : undefined;
}

function yearOf(value: string | undefined): number | null {
  const year = Number(value);
  return /^\d{4}$/.test(value ?? '') && year >= 1870 && year <= 2200 ? year : null;
}

const isDate = (value: string | undefined): value is string =>
  /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

/** A review as plain text: line breaks kept, tags and entities from the export removed. */
export function reviewText(raw: string): string {
  return (
    raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&(?:amp|lt|gt|quot|nbsp|#39);/g, (entity) => ENTITIES[entity] ?? entity)
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/\r\n?/g, '\n')
      .trim()
      .slice(0, REVIEW_BODY_MAX)
  );
}

/**
 * One row per film from all the files: a film's rating, viewings, review, like and watchlist
 * entry are brought together by its Letterboxd address (or its name and year). The watchlist
 * comes last, oldest first, so it joins the backlog in the order it was built.
 */
export function buildItems(files: LetterboxdFile[], options: BuildOptions): BuildResult {
  const drafts = new Map<string, Draft>();
  const counts = { ratings: 0, diary: 0, reviews: 0, watched: 0, watchlist: 0, likes: 0 };
  let skipped = 0;

  function draftFor(row: Record<string, string>): Draft | null {
    const name = row.name ?? '';
    if (name === '') {
      skipped += 1;
      return null;
    }
    const year = yearOf(row.year);
    const key = (row['letterboxd uri'] || `${name}|${year ?? ''}`).toLowerCase();
    let draft = drafts.get(key);
    if (!draft) {
      draft = { name, year, entries: new Map() };
      drafts.set(key, draft);
    }
    return draft;
  }

  const addEntry = (
    draft: Draft,
    entry: { date: string | undefined; rating?: number; rewatch?: boolean },
  ) => {
    if (!isDate(entry.date)) return;
    const existing = draft.entries.get(entry.date);
    draft.entries.set(entry.date, {
      date: entry.date,
      rating: entry.rating ?? existing?.rating,
      rewatch: entry.rewatch || existing?.rewatch,
    });
  };

  for (const file of files) {
    if (!file.kind) continue;
    for (const row of file.rows) {
      const draft = draftFor(row);
      if (!draft) continue;
      switch (file.kind) {
        case 'ratings': {
          const rating = ratingOf(row.rating);
          if (rating !== undefined) draft.rating = rating;
          counts.ratings += 1;
          break;
        }
        case 'diary':
          addEntry(draft, {
            date: row['watched date'] || row.date,
            rating: ratingOf(row.rating),
            rewatch: norm(row.rewatch ?? '') === 'yes',
          });
          counts.diary += 1;
          break;
        case 'reviews': {
          if (!options.reviews) break;
          const text = reviewText(row.review ?? '');
          if (text !== '') draft.review = text;
          addEntry(draft, {
            date: row['watched date'] || row.date,
            rating: ratingOf(row.rating),
            rewatch: norm(row.rewatch ?? '') === 'yes',
          });
          counts.reviews += 1;
          break;
        }
        case 'watched':
          draft.watched = true;
          counts.watched += 1;
          break;
        case 'watchlist':
          if (!options.watchlist) break;
          draft.watchlist = true;
          draft.watchlistedOn = row.date;
          counts.watchlist += 1;
          break;
        case 'likes':
          if (!options.likes) break;
          draft.liked = true;
          counts.likes += 1;
          break;
      }
    }
  }

  const items: ImportItem[] = [];
  const watchlisted: Array<{ on: string; item: ImportItem }> = [];
  for (const draft of drafts.values()) {
    const entries = [...draft.entries.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, IMPORT_ENTRIES_MAX);
    // A film's rating is the one on its ratings page; failing that, the latest viewing's.
    const rating = draft.rating ?? [...entries].reverse().find((entry) => entry.rating)?.rating;
    const item: ImportItem = { name: draft.name.slice(0, 300), year: draft.year };
    if (rating !== undefined) item.rating = rating;
    if (draft.watched) item.watched = true;
    if (draft.liked) item.liked = true;
    if (draft.watchlist) item.watchlist = true;
    if (entries.length > 0) {
      item.entries = entries.map((entry) => ({
        date: entry.date,
        ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
        ...(entry.rewatch ? { rewatch: true } : {}),
      }));
    }
    if (draft.review) item.review = draft.review;
    const onlyWatchlist = item.watchlist && !item.watched && !item.rating && !item.entries;
    if (onlyWatchlist) watchlisted.push({ on: draft.watchlistedOn ?? '', item });
    else items.push(item);
  }
  watchlisted.sort((a, b) => a.on.localeCompare(b.on));
  items.push(...watchlisted.map((entry) => entry.item));
  return { items, counts, skipped };
}

/** Roughly how many bytes the request will be, so a too-large one can be said before it is sent. */
export function payloadSize(items: ImportItem[]): number {
  return new Blob([JSON.stringify({ source: 'letterboxd', items })]).size;
}
