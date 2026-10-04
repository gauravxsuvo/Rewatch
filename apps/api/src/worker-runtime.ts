import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from './config/env';
import { createDatabase, type DatabaseHandle } from './db/client';
import { createBoss, PgBossJobQueue, startWorkers } from './jobs/pg-boss';
import { createEmailSender } from './lib/email/sender';
import { importStarterCatalog } from './modules/catalog-import/starter';
import { createJobHandlers, createServices, type Services } from './services';

export interface WorkerHandle {
  /** Lets in-flight jobs finish (bounded), then releases connections. */
  stop(): Promise<void>;
}

/** Only one instance at a time loads the starter catalog. */
const STARTER_LOCK_KEY = 7_201_005;

/**
 * The background worker: runs queued jobs (emails, purges, imports, reconciliation),
 * owns the cron schedules and queue maintenance. It has its own connection pools, so a
 * slow job never starves requests — whether it runs in its own process (`worker.ts`)
 * or inside the API's (`RUN_WORKER=true`, one container doing both).
 */
export async function startWorker(
  config: AppConfig,
  log: FastifyBaseLogger,
): Promise<WorkerHandle> {
  const database = createDatabase({
    url: config.database.url,
    poolMax: 5,
    applicationName: 'rewatch-worker',
    // Purges and cleanups are batched, but give them more room than requests.
    statementTimeoutMs: 120_000,
    onPoolError: (error) => log.error({ err: error }, 'idle database client error'),
  });

  const boss = createBoss(config.database.url, 'worker');
  boss.on('error', (error) => log.error({ err: error }, 'job queue error'));

  const email = createEmailSender(config.email, log);
  const services = createServices({
    db: database.db,
    config,
    jobs: new PgBossJobQueue(boss),
    email,
    log,
  });

  let starter: Promise<void> | undefined;
  try {
    await boss.start();
    await startWorkers(boss, createJobHandlers(services), log);
    // A wrong password, host or blocked port otherwise shows only as emails that never arrive.
    void email
      .verify?.()
      .then(() => log.info('email: SMTP login ok'))
      .catch((error) =>
        log.error(
          { err: error },
          `email: cannot log in to the SMTP server, so no email will be delivered (${error instanceof Error ? error.message : error})`,
        ),
      );
    if (config.catalogBootstrap) {
      // Slow (a minute or two of provider calls), so it runs beside the jobs, not before them.
      starter = loadStarterCatalog(config, database, services, log);
    }
  } catch (error) {
    await boss.stop({ graceful: false }).catch(() => {});
    await database.close();
    throw error;
  }

  return {
    async stop() {
      await boss.stop({ graceful: true, timeout: 15_000 });
      await starter?.catch(() => {});
      await database.close();
    },
  };
}

async function loadStarterCatalog(
  config: AppConfig,
  database: DatabaseHandle,
  services: Services,
  log: FastifyBaseLogger,
): Promise<void> {
  // A session-level lock on a connection of its own: if this process dies the server lets go.
  const lock = await database.pool.connect();
  try {
    const { rows } = await lock.query<{ locked: boolean }>(
      'select pg_try_advisory_lock($1) as locked',
      [STARTER_LOCK_KEY],
    );
    if (!rows[0]?.locked) return; // another instance is on it
    const result = await importStarterCatalog({
      db: database.db,
      catalog: services.catalogImport,
      enabled: config.catalog.providers,
      musicBrainzUserAgent: config.catalog.musicBrainzUserAgent,
      report: (line, level) => log[level]({ starter: true }, line),
    });
    if (!result.skipped) {
      log.info(result, 'starter catalog loaded');
      // Explore reads precomputed scores, which the hourly job writes: do it now instead of
      // opening on empty shelves for up to an hour.
      if (result.imported > 0) await services.discovery.refreshScores();
    }
  } catch (error) {
    log.error({ err: error }, 'starter catalog failed');
  } finally {
    await lock.query('select pg_advisory_unlock($1)', [STARTER_LOCK_KEY]).catch(() => {});
    lock.release();
  }
}
