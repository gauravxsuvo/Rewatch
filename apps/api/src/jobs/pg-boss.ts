import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { fromDrizzle, PgBoss, type Queue } from 'pg-boss';
import {
  JobName,
  type JobHandlers,
  type JobPayloads,
  type JobQueue,
  type SendJobOptions,
} from './types';

const DAY_SECONDS = 86_400;

/** Queue policies. Changing these is applied by `npm run db:migrate`. */
export const QUEUES: Record<JobName, Omit<Queue, 'name'>> = {
  [JobName.AuthMail]: {
    retryLimit: 6,
    retryDelay: 15,
    retryBackoff: true,
    expireInSeconds: 120,
    deleteAfterSeconds: DAY_SECONDS,
  },
  [JobName.ModerationMail]: {
    retryLimit: 6,
    retryDelay: 15,
    retryBackoff: true,
    expireInSeconds: 120,
    deleteAfterSeconds: DAY_SECONDS,
  },
  [JobName.AccountPurge]: {
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 1800,
    deleteAfterSeconds: 7 * DAY_SECONDS,
  },
  [JobName.AuthCleanup]: {
    retryLimit: 2,
    retryDelay: 300,
    expireInSeconds: 900,
    deleteAfterSeconds: DAY_SECONDS,
  },
  // Provider outages can last hours: back off from 1 minute to a few hours.
  [JobName.CatalogImport]: {
    retryLimit: 8,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    deleteAfterSeconds: 3 * DAY_SECONDS,
  },
  // A slice of work ends after four minutes and hands the import back; an outage backs off.
  [JobName.ImportRun]: {
    retryLimit: 8,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    deleteAfterSeconds: 3 * DAY_SECONDS,
  },
  [JobName.SocialReconcile]: {
    retryLimit: 2,
    retryDelay: 600,
    expireInSeconds: 1800,
    deleteAfterSeconds: 7 * DAY_SECONDS,
  },
  [JobName.DiscoveryScores]: {
    retryLimit: 2,
    retryDelay: 120,
    expireInSeconds: 900,
    deleteAfterSeconds: DAY_SECONDS,
  },
  [JobName.TrackingReconcile]: {
    retryLimit: 2,
    retryDelay: 600,
    expireInSeconds: 1800,
    deleteAfterSeconds: 7 * DAY_SECONDS,
  },
  [JobName.StatisticsReconcile]: {
    retryLimit: 2,
    retryDelay: 600,
    expireInSeconds: 1800,
    deleteAfterSeconds: 7 * DAY_SECONDS,
  },
  [JobName.TasteRefresh]: {
    retryLimit: 1,
    retryDelay: 120,
    expireInSeconds: 900,
    deleteAfterSeconds: DAY_SECONDS,
  },
  [JobName.TasteMaintain]: {
    retryLimit: 2,
    retryDelay: 600,
    expireInSeconds: 1800,
    deleteAfterSeconds: 7 * DAY_SECONDS,
  },
  [JobName.MoodsRefresh]: {
    retryLimit: 1,
    retryDelay: 300,
    expireInSeconds: 1800,
    deleteAfterSeconds: DAY_SECONDS,
  },
  [JobName.RecommendationsMaintain]: {
    retryLimit: 2,
    retryDelay: 600,
    expireInSeconds: 1800,
    deleteAfterSeconds: 7 * DAY_SECONDS,
  },
  [JobName.ConversationMaintain]: {
    retryLimit: 2,
    retryDelay: 600,
    expireInSeconds: 1800,
    deleteAfterSeconds: 7 * DAY_SECONDS,
  },
  [JobName.CatalogRefresh]: {
    retryLimit: 2,
    retryDelay: 600,
    expireInSeconds: 900,
    deleteAfterSeconds: 7 * DAY_SECONDS,
  },
};

/** Recurring jobs (cron, UTC). Registered by the worker on start. */
export const SCHEDULES: Array<{ name: JobName; cron: string }> = [
  { name: JobName.AccountPurge, cron: '17 3 * * *' },
  { name: JobName.AuthCleanup, cron: '7 * * * *' },
  { name: JobName.CatalogRefresh, cron: '23 4 * * *' },
  { name: JobName.SocialReconcile, cron: '41 3 * * *' },
  { name: JobName.TrackingReconcile, cron: '53 3 * * *' },
  { name: JobName.StatisticsReconcile, cron: '29 4 * * *' },
  { name: JobName.DiscoveryScores, cron: '13 * * * *' },
  { name: JobName.TasteRefresh, cron: '*/15 * * * *' },
  { name: JobName.TasteMaintain, cron: '47 4 * * *' },
  { name: JobName.MoodsRefresh, cron: '27 * * * *' },
  { name: JobName.RecommendationsMaintain, cron: '57 4 * * *' },
  { name: JobName.ConversationMaintain, cron: '11 4 * * *' },
];

/**
 * - `installer` creates/migrates the pg-boss schema (run by `db:migrate`, never at request time)
 * - `producer` only enqueues (API process)
 * - `worker` runs handlers, maintenance and cron schedules (worker process)
 */
export type BossRole = 'installer' | 'producer' | 'worker';

export function createBoss(connectionString: string, role: BossRole): PgBoss {
  return new PgBoss({
    connectionString,
    application_name: `rewatch-${role === 'worker' ? 'worker' : 'jobs'}`,
    max: role === 'worker' ? 5 : 2,
    migrate: role === 'installer',
    createSchema: role === 'installer',
    supervise: role === 'worker',
    schedule: role === 'worker',
  });
}

/** Creates or migrates the pg-boss schema and makes queue definitions match `QUEUES`. */
export async function installJobSchema(connectionString: string): Promise<void> {
  const boss = createBoss(connectionString, 'installer');
  boss.on('error', () => {}); // surfaced by the awaited calls below
  await boss.start();
  try {
    for (const [name, options] of Object.entries(QUEUES)) {
      if (await boss.getQueue(name)) await boss.updateQueue(name, options);
      else await boss.createQueue(name, options);
    }
  } finally {
    await boss.stop({ graceful: false });
  }
}

export class PgBossJobQueue implements JobQueue {
  constructor(private readonly boss: PgBoss) {}

  async send<N extends JobName>(
    name: N,
    data: JobPayloads[N],
    options: SendJobOptions = {},
  ): Promise<void> {
    await this.boss.send(name, data, options.tx ? { db: fromDrizzle(options.tx, sql) } : undefined);
  }
}

/** Subscribes every handler and registers cron schedules (worker process). */
export async function startWorkers(
  boss: PgBoss,
  handlers: JobHandlers,
  log: Pick<FastifyBaseLogger, 'debug' | 'error'>,
): Promise<void> {
  for (const name of Object.values(JobName)) {
    const handler = handlers[name] as (data: unknown) => Promise<void>;
    await boss.work(name, async (jobs) => {
      for (const job of jobs) {
        log.debug({ job: { id: job.id, name } }, 'job started');
        try {
          await handler(job.data);
        } catch (error) {
          // The queue retries with backoff and keeps the reason in its own table, where nobody looks.
          log.error(
            { err: error, job: { id: job.id, name } },
            `job ${name} failed (it will be retried)`,
          );
          throw error;
        }
      }
    });
  }
  for (const { name, cron } of SCHEDULES) {
    await boss.schedule(name, cron, {}, { tz: 'UTC' });
  }
}
