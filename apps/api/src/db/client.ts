import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Anything queries can run on: the pool-backed database or an open transaction. */
export type DbExecutor = Database | Transaction;

export interface DatabaseHandle {
  db: Database;
  pool: pg.Pool;
  close(): Promise<void>;
}

export interface DatabaseOptions {
  url: string;
  poolMax?: number;
  applicationName?: string;
  /** Server-side guard against runaway queries. */
  statementTimeoutMs?: number;
  onPoolError?: (error: Error) => void;
}

export function createDatabase(options: DatabaseOptions): DatabaseHandle {
  const pool = new pg.Pool({
    connectionString: options.url,
    max: options.poolMax ?? 10,
    application_name: options.applicationName ?? 'rewatch-api',
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    // JIT compiles an expression per query, which is far dearer than running a short one: the
    // notification centre's visibility checks cost 170 ms of compiling for 2 ms of work. Every
    // query this application runs is short, so it is off.
    options: `-c statement_timeout=${options.statementTimeoutMs ?? 15_000} -c jit=off`,
  });
  // An idle client erroring (e.g. DB restart) must not crash the process.
  pool.on('error', (error) => options.onPoolError?.(error));

  const db = drizzle({ client: pool, schema, casing: 'snake_case' });
  return {
    db,
    pool,
    close: () => pool.end(),
  };
}
