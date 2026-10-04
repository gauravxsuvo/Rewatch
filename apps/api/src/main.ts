import { buildApp } from './app';
import { ConfigError, loadConfig, loadDotEnv } from './config/env';
import { createDatabase } from './db/client';
import { createBoss, PgBossJobQueue } from './jobs/pg-boss';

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
  await boss.stop({ graceful: false });
  await database.close();
  process.exit(1);
}
