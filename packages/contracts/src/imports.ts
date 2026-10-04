import { z } from 'zod';
import { REVIEW_BODY_MAX } from './reviews';
import { DIARY_NOTE_MAX, ratingSchema } from './tracking';

/**
 * Bringing a history in from somewhere else (the first source is a Letterboxd export). The
 * browser reads the files and sends one row per film; the server matches each film to a work,
 * adds the ones Rewatch does not hold yet, and applies what the person did with it.
 */
export const IMPORT_SOURCES = ['letterboxd'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

export const IMPORT_STATUSES = ['queued', 'running', 'done', 'failed', 'cancelled'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** Films in one import. A big Letterboxd history is a few thousand. */
export const IMPORT_MAX_ITEMS = 6000;
/** Viewings of one film. */
export const IMPORT_ENTRIES_MAX = 60;
/** Imports a person may start in a day. */
export const IMPORTS_PER_DAY = 5;
/** How many films that could not be matched an import lists back. */
export const IMPORT_UNMATCHED_SHOWN = 300;

export const ImportErrorCode = {
  /** An import of theirs is still running. */
  AlreadyRunning: 'import_running',
  TooManyImports: 'too_many_imports',
} as const;

const calendarDate = z.iso.date();

export const importEntrySchema = z
  .object({
    /** When it was watched. */
    date: calendarDate,
    rating: ratingSchema.optional(),
    rewatch: z.boolean().optional(),
    note: z.string().trim().min(1).max(DIARY_NOTE_MAX).optional(),
  })
  .strict();

/** One film and everything the export says about it. */
export const importItemSchema = z
  .object({
    name: z.string().trim().min(1).max(300),
    year: z.number().int().min(1870).max(2200).nullable(),
    rating: ratingSchema.optional(),
    watched: z.boolean().optional(),
    liked: z.boolean().optional(),
    watchlist: z.boolean().optional(),
    entries: z.array(importEntrySchema).max(IMPORT_ENTRIES_MAX).optional(),
    review: z.string().trim().min(1).max(REVIEW_BODY_MAX).optional(),
  })
  .strict();

export const importStartBodySchema = z
  .object({
    source: z.enum(IMPORT_SOURCES),
    items: z.array(importItemSchema).min(1).max(IMPORT_MAX_ITEMS),
  })
  .strict();

export const importProgressSchema = z.object({
  id: z.uuid(),
  source: z.enum(IMPORT_SOURCES),
  status: z.enum(IMPORT_STATUSES),
  total: z.number().int(),
  /** Films dealt with so far, whatever came of them. */
  processed: z.number().int(),
  /** Films applied to the account. */
  imported: z.number().int(),
  /** Of those, how many were new to Rewatch (found in the wider catalog and added). */
  added: z.number().int(),
  /** Films nothing could be matched to. */
  notFound: z.number().int(),
  /** Films that could not be applied (an error). */
  failed: z.number().int(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

export const importUnmatchedSchema = z.object({
  name: z.string(),
  year: z.number().int().nullable(),
  reason: z.string(),
});

/** Where the person's latest import stands (`import` is null if they never started one). */
export const importStateSchema = z.object({
  import: importProgressSchema.nullable(),
  /** Films that were not imported, up to `IMPORT_UNMATCHED_SHOWN`. */
  unmatched: z.array(importUnmatchedSchema),
});

export type ImportEntry = z.infer<typeof importEntrySchema>;
export type ImportItem = z.infer<typeof importItemSchema>;
export type ImportStartBody = z.input<typeof importStartBodySchema>;
export type ImportProgress = z.infer<typeof importProgressSchema>;
export type ImportUnmatched = z.infer<typeof importUnmatchedSchema>;
export type ImportState = z.infer<typeof importStateSchema>;
