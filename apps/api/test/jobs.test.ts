import { sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBoss, PgBossJobQueue, startWorkers } from '../src/jobs/pg-boss';
import { MemoryEmailSender } from '../src/lib/email/sender';
import { createJobHandlers, createServices } from '../src/services';
import { useTestApp } from './support/app';
import { signup } from './support/auth';

/**
 * Exercises the real pg-boss queue (the other suites use the inline queue).
 * The template database already has the pg-boss schema: `runMigrations` installs it.
 */
const ctx = useTestApp();
let boss: PgBoss;

beforeAll(async () => {
  boss = createBoss(ctx().config.database.url, 'producer');
  boss.on('error', () => {});
  await boss.start();
});

afterAll(async () => {
  await boss?.stop({ graceful: false });
});

const countJobs = async (name: string) => {
  const { rows } = await ctx().database.pool.query(
    'SELECT count(*)::int AS n FROM pgboss.job WHERE name = $1',
    [name],
  );
  return rows[0].n as number;
};

describe('pg-boss job queue', () => {
  it('enqueues inside a transaction only if it commits', async () => {
    const queue = new PgBossJobQueue(boss);
    const before = await countJobs('auth.cleanup');

    await expect(
      ctx().database.db.transaction(async (tx) => {
        await queue.send('auth.cleanup', {}, { tx });
        await tx.execute(sql`SELECT 1`);
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect(await countJobs('auth.cleanup')).toBe(before);

    await ctx().database.db.transaction(async (tx) => {
      await queue.send('auth.cleanup', {}, { tx });
    });
    expect(await countJobs('auth.cleanup')).toBe(before + 1);
  });

  it('a worker delivers queued auth emails', async () => {
    const user = await signup(ctx().app);
    const worker = createBoss(ctx().config.database.url, 'worker');
    worker.on('error', () => {});
    const mail = new MemoryEmailSender();
    const services = createServices({
      db: ctx().database.db,
      config: ctx().config,
      jobs: new PgBossJobQueue(worker),
      email: mail,
    });
    await new PgBossJobQueue(boss).send('auth.mail', { kind: 'verify_email', userId: user.id });

    await worker.start();
    try {
      await startWorkers(worker, createJobHandlers(services), {
        debug: () => {},
        error: () => {},
      });
      await expect
        .poll(() => mail.sent.find((m) => m.to === user.email), { timeout: 15_000, interval: 200 })
        .toBeDefined();
    } finally {
      await worker.stop({ graceful: false });
    }
    expect(mail.sent.find((m) => m.to === user.email)?.text).toContain('/verify-email?token=');
  });

  it('defines every queue with its retry policy', async () => {
    const { rows } = await ctx().database.pool.query(
      "SELECT name, retry_limit FROM pgboss.queue WHERE name NOT LIKE '__pgboss%' ORDER BY name",
    );
    expect(rows).toEqual([
      { name: 'account.purge', retry_limit: 3 },
      { name: 'auth.cleanup', retry_limit: 2 },
      { name: 'auth.mail', retry_limit: 6 },
      { name: 'catalog.import', retry_limit: 8 },
      { name: 'catalog.refresh', retry_limit: 2 },
      { name: 'conversation.maintain', retry_limit: 2 },
      { name: 'discovery.scores', retry_limit: 2 },
      { name: 'import.run', retry_limit: 8 },
      { name: 'moderation.mail', retry_limit: 6 },
      { name: 'moods.refresh', retry_limit: 1 },
      { name: 'recommendations.maintain', retry_limit: 2 },
      { name: 'social.reconcile', retry_limit: 2 },
      { name: 'statistics.reconcile', retry_limit: 2 },
      { name: 'taste.maintain', retry_limit: 2 },
      { name: 'taste.refresh', retry_limit: 1 },
      { name: 'tracking.reconcile', retry_limit: 2 },
    ]);
  });
});
