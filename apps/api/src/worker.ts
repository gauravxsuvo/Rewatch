/**
 * Background worker process: runs queued jobs (emails, purges, cleanup) and
 * owns cron schedules and queue maintenance. Shares all domain code with the
 * API through `createServices`. (The API can also run it in-process:
 * `RUN_WORKER=true`, see `worker-runtime.ts`.)
 */
import { pino } from 'pino';
import { ConfigError, loadConfig, loadDotEnv } from './config/env';
import { startWorker, type WorkerHandle } from './worker-runtime';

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

let worker: WorkerHandle;
try {
  worker = await startWorker(config, log);
  log.info('worker started');
} catch (error) {
  log.error({ err: error }, 'worker failed to start (did you run `npm run db:migrate`?)');
  process.exit(1);
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, 'worker shutting down');
  try {
    await worker.stop();
  } catch (error) {
    log.error({ err: error }, 'error during worker shutdown');
    process.exitCode = 1;
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
