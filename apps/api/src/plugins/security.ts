import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';

export interface SecurityOptions {
  allowedOrigins: string[];
  isProduction: boolean;
}

/** Strict CSP for JSON responses: nothing may load, nothing may frame us. */
const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

async function securityPlugin(app: FastifyInstance, options: SecurityOptions) {
  await app.register(helmet, {
    global: true,
    // CSP is applied below so the OpenAPI UI (which sets its own) keeps working.
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts: options.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('content-security-policy')) {
      reply.header('content-security-policy', API_CSP);
    }
    return payload;
  });

  const allowed = new Set(options.allowedOrigins);
  await app.register(cors, {
    // Only allow-listed web origins may make credentialed cross-origin calls.
    origin: (origin, callback) => callback(null, origin === undefined || allowed.has(origin)),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['content-type', 'authorization', 'x-request-id'],
    exposedHeaders: ['x-request-id', 'retry-after'],
    maxAge: 600,
  });
}

export default fp(securityPlugin, { name: 'security' });
