import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { loadDotEnv } from '../../src/config/env';

loadDotEnv();

export const TEMPLATE_DATABASE = 'rewatch_test_template';
export const TEST_DATABASE_PREFIX = 'rewatch_test_f_';

export function adminUrl(): string {
  return (
    process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://rewatch:rewatch@localhost:5432/postgres'
  );
}

export function databaseUrl(name: string): string {
  const url = new URL(adminUrl());
  url.pathname = `/${name}`;
  return url.toString();
}

/** Runs `fn` with a short-lived admin connection (CREATE/DROP DATABASE can't run in a pool txn). */
export async function withAdmin<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

export async function dropDatabase(client: pg.Client, name: string) {
  await client.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
}

export async function createEmptyDatabase(): Promise<string> {
  const name = `${TEST_DATABASE_PREFIX}${randomUUID().replaceAll('-', '')}`;
  await withAdmin((client) => client.query(`CREATE DATABASE ${quoteIdent(name)}`));
  return name;
}

/** Clones the migrated template: each test file gets a fully isolated, migrated database. */
export async function createDatabaseFromTemplate(): Promise<string> {
  const name = `${TEST_DATABASE_PREFIX}${randomUUID().replaceAll('-', '')}`;
  await withAdmin((client) =>
    client.query(`CREATE DATABASE ${quoteIdent(name)} TEMPLATE ${quoteIdent(TEMPLATE_DATABASE)}`),
  );
  return name;
}

export async function dropTestDatabase(name: string) {
  await withAdmin((client) => dropDatabase(client, name));
}
