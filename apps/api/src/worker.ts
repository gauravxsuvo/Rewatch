/**
 * Background worker process: runs queued jobs (emails, purges, cleanup) and
 * owns cron schedules and queue maintenance. Shares all domain code with the
 * API through `createServices`.
 */
import { pino } from 'pino';
import { ConfigError, loadConfig, loadDotEnv } from './config/env';
import { createDatabase } from './db/client';
import { createBoss, PgBossJobQueue, startWorkers } from './jobs/pg-boss';
import { createEmailSender } from './lib/email/sender';
import { createJobHandlers, createServices } from './services';

loadDotEnv();

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
}

const log = pino({
  name: 'rewatch-worker',
  level: config.logLevel,
  redact: { paths: ['*.password', '*.token'], censor: '[redacted]' },
  ...(config.env === 'development'
    ? { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } } }
    : {}),
});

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

const services = createServices({
  db: database.db,
  config,
  jobs: new PgBossJobQueue(boss),
  email: createEmailSender(config.email, log),
  log,
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, 'worker shutting down');
  try {
    // Lets in-flight jobs finish (bounded), then releases connections.
    await boss.stop({ graceful: true, timeout: 15_000 });
    await database.close();
  } catch (error) {
    log.error({ err: error }, 'error during worker shutdown');
    process.exitCode = 1;
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await boss.start();
  await startWorkers(boss, createJobHandlers(services), log);
  log.info('worker started');
} catch (error) {
  log.error({ err: error }, 'worker failed to start (did you run `npm run db:migrate`?)');
  await database.close();
  process.exit(1);
}
