import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { rateLimited } from '../lib/errors';

export interface RateLimitOptions {
  max: number;
  windowMs: number;
  /** The address a request is counted against (see `lib/client-ip.ts`). */
  clientIp?: (request: FastifyRequest) => string;
}

/**
 * Global per-client rate limit. Routes can tighten it with
 * `config: { rateLimit: { max, timeWindow } }`.
 *
 * Phase 1 uses the in-memory store (correct for a single instance). Running
 * multiple API instances requires the Redis store — see plan.md Phase 18.
 */
async function rateLimitPlugin(app: FastifyInstance, options: RateLimitOptions) {
  await app.register(rateLimit, {
    global: true,
    max: options.max,
    timeWindow: options.windowMs,
    // Keyed by client IP (runs before authentication, so floods are cut off
    // before any session lookup). Correct client IPs behind proxies depend on
    // TRUST_PROXY and the client-IP settings — see ENVIRONMENT.md.
    keyGenerator: (request) => (options.clientIp ? options.clientIp(request) : request.ip),
    errorResponseBuilder: (_request, context) => rateLimited(Math.ceil(context.ttl / 1000)),
  });
}

export default fp(rateLimitPlugin, { name: 'rate-limit' });
