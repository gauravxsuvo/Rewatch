import {
  IMPORT_SOURCES,
  IMPORT_STATUSES,
  type ImportItem,
  type ImportSource,
  type ImportStatus,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { media } from './catalog';
import { oneOf, primaryId, timestamptz } from './columns';

/** Where one film of an import stands. */
export const IMPORT_ITEM_STATES = ['pending', 'done', 'not_found', 'failed'] as const;
export type ImportItemState = (typeof IMPORT_ITEM_STATES)[number];

/**
 * A history brought in from another service (ADR-068): one row per attempt, and one row per film
 * in `import_items`. The worker works through the films in slices, so an import survives a restart
 * and a provider outage; `lease_until` keeps two workers off the same import. A person has at
 * most one import queued or running (the partial unique index), and the finished ones are kept
 * for a while so the result can still be read.
 */
export const imports = pgTable(
  'imports',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    source: text().$type<ImportSource>().notNull(),
    status: text().$type<ImportStatus>().notNull().default('queued'),
    total: integer().notNull(),
    /** Films dealt with: `imported + not_found + failed`. */
    processed: integer().notNull().default(0),
    imported: integer().notNull().default(0),
    /** Of the imported ones, how many were new to the catalog. */
    added: integer().notNull().default(0),
    notFound: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    leaseUntil: timestamptz(),
    createdAt: timestamptz().notNull().defaultNow(),
    startedAt: timestamptz(),
    finishedAt: timestamptz(),
  },
  (t) => [
    index('imports_user_idx').on(t.userId, t.createdAt.desc()),
    uniqueIndex('imports_open_key')
      .on(t.userId)
      .where(sql`${t.status} IN ('queued', 'running')`),
    check('imports_source_check', oneOf(t.source, IMPORT_SOURCES)),
    check('imports_status_check', oneOf(t.status, IMPORT_STATUSES)),
    check(
      'imports_counts_check',
      sql`${t.total} > 0 AND ${t.processed} BETWEEN 0 AND ${t.total}
        AND ${t.imported} >= 0 AND ${t.added} >= 0 AND ${t.notFound} >= 0 AND ${t.failed} >= 0`,
    ),
  ],
);

export const importItems = pgTable(
  'import_items',
  {
    id: primaryId(),
    importId: uuid()
      .notNull()
      .references(() => imports.id, { onDelete: 'cascade' }),
    /** The order of the file, so a watchlist keeps its order. */
    position: integer().notNull(),
    name: text().notNull(),
    year: smallint(),
    payload: jsonb().$type<ImportItem>().notNull(),
    state: text().$type<ImportItemState>().notNull().default('pending'),
    /** Tries that ended in a provider outage; a film is given up after a few. */
    attempts: smallint().notNull().default(0),
    mediaId: uuid().references(() => media.id, { onDelete: 'set null' }),
    /** Why a film was not imported. */
    reason: text(),
  },
  (t) => [
    // The next films to do, and the ones that did not make it.
    index('import_items_run_idx').on(t.importId, t.state, t.attempts, t.position),
    check('import_items_state_check', oneOf(t.state, IMPORT_ITEM_STATES)),
  ],
);
