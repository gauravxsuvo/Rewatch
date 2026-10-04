import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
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

/**
 * Applies all pending migrations. Drizzle runs them in a single transaction and
 * records applied hashes in `drizzle.__drizzle_migrations`, so re-running is a no-op.
 * Then installs/migrates the job queue schema (`pgboss`, owned by pg-boss) and
 * syncs queue definitions — the API and worker never migrate at startup.
 */
export async function runMigrations(
  databaseUrl: string,
  migrationsFolder = findMigrationsFolder(),
) {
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
}
