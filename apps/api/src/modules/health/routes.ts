import { healthResponseSchema, readinessResponseSchema } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { unavailable } from '../../lib/errors';

const READINESS_TIMEOUT_MS = 2_000;

export const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/health',
    {
      schema: {
        tags: ['health'],
        summary: 'Liveness probe',
        response: { 200: healthResponseSchema },
      },
    },
    async () => ({
      status: 'ok' as const,
      version: app.config.version,
      uptimeSeconds: Math.round(process.uptime()),
    }),
  );

  app.get(
    '/health/ready',
    {
      schema: {
        tags: ['health'],
        summary: 'Readiness probe (checks database connectivity)',
        response: { 200: readinessResponseSchema },
      },
    },
    async (request) => {
      const started = performance.now();
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          app.db.execute(sql`select 1`),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('database check timed out')),
              READINESS_TIMEOUT_MS,
            );
          }),
        ]);
      } catch (error) {
        request.log.warn({ err: error }, 'readiness check failed');
        throw unavailable('Database unavailable');
      } finally {
        clearTimeout(timer);
      }
      return {
        status: 'ready' as const,
        checks: {
          database: { ok: true, latencyMs: Math.round((performance.now() - started) * 10) / 10 },
        },
      };
    },
  );
};
