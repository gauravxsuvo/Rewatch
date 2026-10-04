import { runMigrations } from '../src/db/migrate';
import {
  TEMPLATE_DATABASE,
  TEST_DATABASE_PREFIX,
  databaseUrl,
  dropDatabase,
  withAdmin,
} from './support/database';

async function dropLeftoverTestDatabases() {
  await withAdmin(async (client) => {
    const { rows } = await client.query<{ datname: string }>(
      `SELECT datname FROM pg_database WHERE datname LIKE $1`,
      [`${TEST_DATABASE_PREFIX}%`],
    );
    for (const row of rows) await dropDatabase(client, row.datname);
  });
}

/**
 * Builds a fresh migrated template database once per test run. Test files clone it
 * (`CREATE DATABASE … TEMPLATE`), which is far faster than migrating per file.
 */
export default async function setup() {
  try {
    await withAdmin(async (client) => {
      await dropDatabase(client, TEMPLATE_DATABASE);
      await client.query(`CREATE DATABASE "${TEMPLATE_DATABASE}"`);
    });
  } catch (error) {
    throw new Error('Could not reach the test PostgreSQL server. Start it with `npm run db:up`.', {
      cause: error,
    });
  }
  await dropLeftoverTestDatabases();
  await runMigrations(databaseUrl(TEMPLATE_DATABASE));

  return async () => {
    await dropLeftoverTestDatabases();
  };
}
