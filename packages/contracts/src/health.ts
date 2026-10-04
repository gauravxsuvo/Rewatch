import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
  uptimeSeconds: z.number(),
});

export const readinessResponseSchema = z.object({
  status: z.literal('ready'),
  checks: z.object({
    database: z.object({ ok: z.boolean(), latencyMs: z.number() }),
  }),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;
