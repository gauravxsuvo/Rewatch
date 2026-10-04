import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { installJobSchema } from '../jobs/pg-boss';
import { createDatabase } from './client';

/**
 * Locates `drizzle/` by walking up from this module, so the same code works from
 * `src/db` (tsx, tests) and from the bundled `dist/` output.
 */
export function findMigrationsFolder(start = dirname(fileURLToPath(import.meta.url))): string {
  let dir = start;
  for (;;) {
    const candidate = join(dir, 'drizzle');
    if (existsSync(join(candidate, 'meta', '_journal.json'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir)
      throw new Error(`Could not locate the drizzle migrations folder from ${start}`);
    dir = parent;
  }
}

/** Held while migrating so that several instances starting at once take turns. */
const MIGRATION_LOCK_KEY = 7_201_004;

async function withMigrationLock<T>(databaseUrl: string, run: () => Promise<T>): Promise<T> {
  const client = new pg.Client({
    connectionString: databaseUrl,
    application_name: 'rewatch-migrate-lock',
  });
  await client.connect();
  try {
    // Session-level: released by the unlock below, or by the server if this process dies.
    await client.query('select pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    return await run();
  } finally {
    await client.query('select pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

/**
 * Applies all pending migrations. Drizzle runs them in a single transaction and
 * records applied hashes in `drizzle.__drizzle_migrations`, so re-running is a no-op.
 * Then installs/migrates the job queue schema (`pgboss`, owned by pg-boss) and
 * syncs queue definitions. Instances starting together take turns (an advisory
 * lock), so a deploy may run this from every container; the second one finds nothing to do.
 */
export async function runMigrations(
  databaseUrl: string,
  migrationsFolder = findMigrationsFolder(),
) {
  await withMigrationLock(databaseUrl, async () => {
    const handle = createDatabase({
      url: databaseUrl,
      poolMax: 1,
      applicationName: 'rewatch-migrate',
      statementTimeoutMs: 0,
    });
    try {
      await migrate(handle.db, { migrationsFolder });
    } finally {
      await handle.close();
    }
    await installJobSchema(databaseUrl);
  });
}
