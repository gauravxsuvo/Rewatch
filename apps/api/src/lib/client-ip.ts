import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

/** Sent by the web server along with {@link PROXY_SECRET_HEADER}; see `apps/web/src/lib/api/edge.ts`. */
export const CLIENT_IP_HEADER_FROM_WEB = 'x-rewatch-client-ip';
export const PROXY_SECRET_HEADER = 'x-rewatch-proxy-secret';

export interface ClientIpConfig {
  /** Shared with the web server. */
  proxySecret?: string;
  /** Header a trusted edge fills with the client address (`cf-connecting-ip`). */
  header?: string;
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function oneValue(value: string | string[] | undefined): string | undefined {
  return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
}

function validIp(value: string | undefined): string | undefined {
  return value && isIP(value) ? value : undefined;
}

/**
 * The address rate limits and login throttling are keyed by.
 *
 * Behind a platform edge the socket address is the edge's, and `X-Forwarded-For` is
 * whatever the last hop decided to keep. Two sources are believed instead, in order:
 *
 * 1. the web server — it proves who it is with the shared secret, and tells us the
 *    address *its* edge saw (every browser request, and every server-side render,
 *    reaches the API from the web server, so without this the whole site would share
 *    one address and one rate limit);
 * 2. a header the edge itself fills in (`CLIENT_IP_HEADER`, e.g. `cf-connecting-ip`),
 *    for anyone calling the API directly. Only set it when the API can be reached
 *    through that edge alone, or the header is whatever the caller says.
 *
 * Anything else falls back to Fastify's own answer (`TRUST_PROXY` and the socket).
 */
export function clientIpOf(request: FastifyRequest, config: ClientIpConfig): string {
  if (config.proxySecret) {
    const presented = oneValue(request.headers[PROXY_SECRET_HEADER]);
    if (presented && timingSafeEqual(sha256(presented), sha256(config.proxySecret))) {
      const forwarded = validIp(oneValue(request.headers[CLIENT_IP_HEADER_FROM_WEB]));
      if (forwarded) return forwarded;
    }
  }
  if (config.header) {
    const fromEdge = validIp(oneValue(request.headers[config.header]));
    if (fromEdge) return fromEdge;
  }
  return request.ip;
}
