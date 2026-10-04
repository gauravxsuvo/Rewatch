import { buildApp } from './app';
import { ConfigError, loadConfig, loadDotEnv } from './config/env';
import { createDatabase } from './db/client';
import { createBoss, PgBossJobQueue } from './jobs/pg-boss';
import { promoteConfiguredAdmins } from './modules/auth/admins';
import { startWorker, type WorkerHandle } from './worker-runtime';

loadDotEnv();

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
}

const database = createDatabase({
  url: config.database.url,
  poolMax: config.database.poolMax,
  onPoolError: (error) => app.log.error({ err: error }, 'idle database client error'),
});
// Producer only: the API enqueues jobs; the worker process (src/worker.ts) runs them.
const boss = createBoss(config.database.url, 'producer');
boss.on('error', (error) => app.log.error({ err: error }, 'job queue error'));
try {
  await boss.start();
} catch (error) {
  console.error('Job queue unavailable (did you run `npm run db:migrate`?):', error);
  await database.close();
  process.exit(1);
}
const app = await buildApp({ config, database, jobs: new PgBossJobQueue(boss) });

// Accounts verified before the admin list changed (the list also applies as addresses get verified).
try {
  const promoted = await promoteConfiguredAdmins(database.db, config.adminEmails);
  if (promoted.length > 0) app.log.info({ promoted }, 'made admins from ADMIN_EMAILS');
} catch (error) {
  app.log.error({ err: error }, 'could not apply ADMIN_EMAILS');
}

let worker: WorkerHandle | undefined;
if (config.runWorker) {
  try {
    worker = await startWorker(config, app.log.child({ name: 'worker' }));
    app.log.info('worker started in this process');
  } catch (error) {
    app.log.error({ err: error }, 'worker failed to start (did you run `npm run db:migrate`?)');
    await boss.stop({ graceful: false });
    await database.close();
    process.exit(1);
  }
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'shutting down');
  const forceExit = setTimeout(() => {
    app.log.error('graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, 10_000);
  forceExit.unref();
  try {
    await app.close(); // stops accepting connections, drains in-flight requests
    await worker?.stop();
    await boss.stop({ graceful: false });
    await database.close();
  } catch (error) {
    app.log.error({ err: error }, 'error during shutdown');
    process.exitCode = 1;
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error({ err: error }, 'failed to start');
  await worker?.stop().catch(() => {});
  await boss.stop({ graceful: false });
  await database.close();
  process.exit(1);
}
