import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrate';
import { createEmptyDatabase, databaseUrl, dropTestDatabase } from './support/database';

let name: string;
let client: pg.Client;

beforeAll(async () => {
  name = await createEmptyDatabase();
  client = new pg.Client({ connectionString: databaseUrl(name) });
  await client.connect();
});

afterAll(async () => {
  await client?.end();
  if (name) await dropTestDatabase(name);
});

describe('migrations', () => {
  it('apply cleanly to an empty database', async () => {
    await runMigrations(databaseUrl(name));
    const { rows } = await client.query<{ count: string }>(
      'SELECT count(*) FROM drizzle.__drizzle_migrations',
    );
    expect(Number(rows[0]!.count)).toBeGreaterThan(0);
  });

  it('are idempotent when re-run', async () => {
    const before = await client.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id');
    await runMigrations(databaseUrl(name));
    const after = await client.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id');
    expect(after.rows).toEqual(before.rows);
  });

  it('install the required extensions', async () => {
    const { rows } = await client.query<{ extname: string }>('SELECT extname FROM pg_extension');
    expect(rows.map((r) => r.extname)).toEqual(
      expect.arrayContaining(['citext', 'pg_trgm', 'unaccent']),
    );
  });

  it('provide uuidv7() (built in on PostgreSQL 18, supplied by the baseline before that)', async () => {
    const { rows } = await client.query<{ id: string }>('SELECT uuidv7()::text AS id');
    // Version 7, RFC 4122 variant.
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-/);
  });

  it('make uuidv7() ids sort by when they were made, and never repeat', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const { rows } = await client.query<{ id: string }>('SELECT uuidv7()::text AS id');
      ids.push(rows[0]!.id);
      await new Promise((resolve) => setTimeout(resolve, 4)); // a millisecond is the clock's grain
    }
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    const { rows } = await client.query<{ n: string }>(
      'SELECT count(DISTINCT uuidv7())::text AS n FROM generate_series(1, 2000)',
    );
    expect(Number(rows[0]!.n)).toBe(2000);
  });

  it('install set_updated_at() which bumps updated_at on update', async () => {
    await client.query(`
      CREATE TEMP TABLE t (id int PRIMARY KEY, v text, updated_at timestamptz NOT NULL DEFAULT '2000-01-01');
      CREATE TRIGGER t_updated BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION set_updated_at();
      INSERT INTO t (id, v) VALUES (1, 'a');
      UPDATE t SET v = 'b' WHERE id = 1;
    `);
    const { rows } = await client.query<{ updated_at: Date }>('SELECT updated_at FROM t');
    expect(rows[0]!.updated_at.getUTCFullYear()).toBeGreaterThan(2000);
  });
});

describe('migrations started together', () => {
  it('take turns: every instance succeeds and each migration is recorded once', async () => {
    const racing = await createEmptyDatabase();
    try {
      const url = databaseUrl(racing);
      // A deploy starts several containers at once, each running the migrations first.
      await Promise.all([runMigrations(url), runMigrations(url), runMigrations(url)]);

      const probe = new pg.Client({ connectionString: url });
      await probe.connect();
      try {
        const { rows } = await probe.query<{ total: string; distinct: string }>(
          `SELECT count(*) AS total, count(DISTINCT hash) AS distinct FROM drizzle.__drizzle_migrations`,
        );
        expect(Number(rows[0]!.total)).toBe(Number(rows[0]!.distinct));
        const queues = await probe.query(`SELECT 1 FROM pgboss.queue WHERE name = 'auth.mail'`);
        expect(queues.rowCount).toBe(1);
      } finally {
        await probe.end();
      }
    } finally {
      await dropTestDatabase(racing);
    }
  });
});
