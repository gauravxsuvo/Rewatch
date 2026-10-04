import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';

/**
 * Every route as registered, with the requirements its guard declares
 * (`requireAuth` carries them). A route nobody guarded has none.
 */
type Declared = {
  key: string;
  method: string;
  url: string;
  requirements?: Record<string, unknown>;
};
const declared: Declared[] = [];

useTestApp({
  onRoute: (route) => {
    const guards = ([] as unknown[]).concat(route.preHandler ?? []);
    const guard = guards.find((g) => typeof g === 'function' && 'requirements' in (g as object)) as
      { requirements: Record<string, unknown> } | undefined;
    for (const method of ([] as string[]).concat(route.method as string | string[])) {
      declared.push({
        key: `${method} ${route.url}`,
        method,
        url: route.url,
        requirements: guard?.requirements,
      });
    }
  },
});

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Routes that change something but stay open to a suspended account, and why. A
 * suspension stops a person *posting*; it must not stop them securing their
 * account, protecting themselves from others, leaving, or undoing what they did.
 */
const OPEN_TO_SUSPENDED: Record<string, string> = {
  'POST /v1/auth/logout': 'signing out',
  'POST /v1/auth/password/change': 'securing the account',
  'POST /v1/auth/email/change': 'securing the account',
  'POST /v1/auth/verify-email/resend': 'securing the account',
  'POST /v1/auth/sessions/revoke-all': 'securing the account',
  'DELETE /v1/auth/sessions/:id': 'securing the account',
  'POST /v1/me/deactivate': 'leaving; a suspension survives it',
  'POST /v1/me/delete': 'leaving; a suspension survives it',
  'POST /v1/users/:username/block': 'protecting yourself from someone',
  'DELETE /v1/users/:username/block': 'protecting yourself from someone',
  'POST /v1/users/:username/mute': 'protecting yourself from someone',
  'DELETE /v1/users/:username/mute': 'protecting yourself from someone',
  'DELETE /v1/users/:username/follow': 'undoing, not posting',
  'DELETE /v1/me/follow-requests/:userId': 'declining someone, not posting',
  'POST /v1/notifications/read': 'reading what was sent to you',
  'PATCH /v1/me/notification-preferences': 'choosing what you are told',
  'PUT /v1/me/recommendations/:mediaId/feedback':
    'a private preference about what is offered to you; posts nothing',
  'DELETE /v1/me/recommendations/:mediaId/feedback': 'undoing, not posting',
};

/** Routes that need no account at all (signing up, signing in, recovering, redeeming a link). */
const PUBLIC_WRITES = new Set([
  'POST /v1/auth/signup',
  'POST /v1/auth/login',
  'POST /v1/auth/password/forgot',
  'POST /v1/auth/password/reset',
  'POST /v1/auth/verify-email',
  'POST /v1/auth/email/confirm',
]);

describe('the guards every route declares', () => {
  it('has seen the whole API', () => {
    expect(declared.length).toBeGreaterThan(120);
    expect(declared.some((route) => route.key === 'POST /v1/reports')).toBe(true);
  });

  it('every route that writes either refuses suspended accounts or says why not', () => {
    const missing = declared
      .filter((route) => UNSAFE.has(route.method))
      .filter((route) => !PUBLIC_WRITES.has(route.key) && !(route.key in OPEN_TO_SUSPENDED))
      .filter((route) => route.requirements?.write !== true)
      .map((route) => route.key);
    expect(
      missing,
      'a route that writes must say `write: true` (or be listed above with a reason)',
    ).toEqual([]);
  });

  it('the list of exceptions has no stale entries, and none of them is quietly guarded after all', () => {
    const keys = new Map(declared.map((route) => [route.key, route]));
    for (const key of Object.keys(OPEN_TO_SUSPENDED)) {
      const route = keys.get(key);
      expect(route, `${key} no longer exists`).toBeDefined();
      expect(route!.requirements, `${key} must need an account`).toBeDefined();
      expect(
        route!.requirements!.write,
        `${key} now refuses suspended accounts: drop it from the list`,
      ).not.toBe(true);
    }
    for (const key of PUBLIC_WRITES) {
      const route = keys.get(key);
      expect(route, `${key} no longer exists`).toBeDefined();
      expect(route!.requirements, `${key} is public`).toBeUndefined();
    }
  });

  it('no route that writes is open to anonymous people unless it is one of the public ones', () => {
    const anonymous = declared
      .filter((route) => UNSAFE.has(route.method) && !route.requirements)
      .map((route) => route.key)
      .sort();
    expect(anonymous).toEqual([...PUBLIC_WRITES].sort());
  });

  it('everything under /admin needs a moderator, and the raw audit trail an admin', () => {
    const admin = declared.filter((route) => route.url.startsWith('/v1/admin'));
    expect(admin.length).toBeGreaterThanOrEqual(10);
    for (const route of admin) {
      expect(route.requirements?.role, route.key).toMatch(/^(moderator|admin)$/);
      if (UNSAFE.has(route.method)) expect(route.requirements?.write, route.key).toBe(true);
    }
    expect(admin.find((route) => route.url === '/v1/admin/audit')!.requirements?.role).toBe(
      'admin',
    );
  });
});
