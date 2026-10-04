import type { JobHandlers, JobName, JobPayloads, JobQueue } from './types';

interface PendingJob {
  name: JobName;
  data: unknown;
}

/**
 * In-process queue for tests: jobs wait until `drain()` runs them, mirroring the
 * asynchronous behaviour of the real queue while staying deterministic.
 */
export class InlineJobQueue implements JobQueue {
  readonly pending: PendingJob[] = [];
  private handlers: JobHandlers | undefined;

  bind(handlers: JobHandlers): void {
    this.handlers = handlers;
  }

  async send<N extends JobName>(name: N, data: JobPayloads[N]): Promise<void> {
    this.pending.push({ name, data: structuredClone(data) });
  }

  /** Runs queued jobs (including jobs they enqueue) until the queue is empty. */
  async drain(): Promise<void> {
    if (!this.handlers) throw new Error('InlineJobQueue: no handlers bound');
    for (let job = this.pending.shift(); job; job = this.pending.shift()) {
      const handler = this.handlers[job.name] as (data: unknown) => Promise<void>;
      await handler(job.data);
    }
  }
}
