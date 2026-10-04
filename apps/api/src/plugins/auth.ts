import { AuthErrorCode, type UserRole } from '@rewatch/contracts';
import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { SessionConfig } from '../config/env';
import { clientIpOf } from '../lib/client-ip';
import { AppError, csrfRejected, forbidden, unauthenticated } from '../lib/errors';
import type { AuthService } from '../modules/auth/service';
import type { IssuedSession, RequestContext, Viewer } from '../modules/auth/types';

declare module 'fastify' {
  interface FastifyRequest {
    /** The authenticated user, or null for anonymous requests. Never trust anything else. */
    viewer: Viewer | null;
  }
}

export interface AuthPluginOptions {
  auth: AuthService;
  session: SessionConfig;
  allowedOrigins: string[];
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1];
}

/**
 * Resolves `request.viewer` from a Bearer token or the session cookie, and
 * enforces the CSRF policy:
 *  - any unsafe request whose `Origin` is not allow-listed is rejected (this
 *    also covers login/signup CSRF, which carry no session yet);
 *  - unsafe requests authenticated by cookie must carry an allowed `Origin`.
 * Bearer-authenticated requests are not CSRF-able (browsers never attach them).
 */
async function authPlugin(app: FastifyInstance, options: AuthPluginOptions) {
  await app.register(cookie);
  app.decorateRequest('viewer', null);

  const allowed = new Set(options.allowedOrigins);
  const { cookieName } = options.session;

  app.addHook('onRequest', async (request, reply) => {
    const unsafe = !SAFE_METHODS.has(request.method);
    const origin = request.headers.origin;
    if (unsafe && origin !== undefined && !allowed.has(origin)) throw csrfRejected();

    const bearer = bearerToken(request.headers.authorization);
    const cookieToken = bearer ? undefined : request.cookies[cookieName];
    const token = bearer ?? cookieToken;
    if (!token) return;

    const viewer = await options.auth.resolveSession(token);
    if (!viewer) {
      // Stale cookie (expired/revoked session): tell the browser to drop it.
      if (cookieToken) clearSessionCookie(reply, options.session);
      return;
    }
    const via = bearer ? 'bearer' : 'cookie';
    if (via === 'cookie' && unsafe && origin === undefined) throw csrfRejected();
    request.viewer = { ...viewer, via };
  });
}

export default fp(authPlugin, { name: 'auth', dependencies: ['error-handler'] });

// ── Cookies ──────────────────────────────────────────────────────────────────

export function setSessionCookie(
  reply: FastifyReply,
  config: SessionConfig,
  session: IssuedSession,
) {
  reply.setCookie(config.cookieName, session.token, {
    httpOnly: true,
    secure: config.secureCookie,
    sameSite: 'lax',
    path: '/',
    expires: session.expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, config: SessionConfig) {
  reply.clearCookie(config.cookieName, {
    httpOnly: true,
    secure: config.secureCookie,
    sameSite: 'lax',
    path: '/',
  });
}

// ── Guards ───────────────────────────────────────────────────────────────────

const ROLE_RANK: Record<UserRole, number> = { user: 0, moderator: 1, admin: 2 };

export interface AuthRequirements {
  /** Creates or changes content: suspended accounts are refused. */
  write?: boolean;
  /** Requires a verified email address. */
  verified?: boolean;
  /** Minimum role. */
  role?: UserRole;
}

/**
 * Route guard (`preHandler`). Every protected route declares one. The guard
 * carries its requirements (`guard.requirements`) so a test can walk every
 * registered route and check that each one that writes refuses suspended accounts.
 */
export function requireAuth(requirements: AuthRequirements = {}) {
  const guard = async function authGuard(request: FastifyRequest) {
    const viewer = request.viewer;
    if (!viewer) throw unauthenticated();
    if (requirements.write && viewer.status === 'suspended') {
      throw new AppError(403, AuthErrorCode.AccountSuspended, 'Your account is suspended');
    }
    if (requirements.verified && !viewer.emailVerified) {
      throw new AppError(403, AuthErrorCode.EmailUnverified, 'Verify your email address first');
    }
    if (requirements.role && ROLE_RANK[viewer.role] < ROLE_RANK[requirements.role]) {
      throw forbidden();
    }
  };
  return Object.assign(guard, { requirements });
}

/** The viewer of a guarded route (throws if a route forgot its guard). */
export function viewerOf(request: FastifyRequest): Viewer {
  if (!request.viewer) throw unauthenticated();
  return request.viewer;
}

export function requestContext(request: FastifyRequest): RequestContext {
  return {
    ip: clientIpOf(request, request.server.config.clientIp),
    userAgent: request.headers['user-agent'] ?? null,
  };
}
