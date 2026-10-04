import { describe, expect, it } from 'vitest';
import { CLIENT_IP_HEADER_FROM_WEB, PROXY_SECRET_HEADER } from '../src/lib/client-ip';
import { TEST_ORIGIN, useTestApp } from './support/app';
import { nextIp, uniqueUser } from './support/auth';

const SECRET = 'a-shared-secret-of-more-than-32-characters';
const ctx = useTestApp({
  config: {
    // Three requests a minute per client, so a shared address is easy to see.
    rateLimit: { max: 3, windowMs: 60_000 },
    clientIp: { proxySecret: SECRET, header: 'cf-connecting-ip' },
  },
});

const health = (remoteAddress: string, headers: Record<string, string> = {}) =>
  ctx().app.inject({ method: 'GET', url: '/v1/health', remoteAddress, headers });
const viaWeb = (browserIp: string, socket = '10.1.1.1') =>
  health(socket, { [PROXY_SECRET_HEADER]: SECRET, [CLIENT_IP_HEADER_FROM_WEB]: browserIp });

describe('the address a request is counted against', () => {
  it('is the browser behind the web server, not the web server', async () => {
    // One web server, many visitors: each has a budget of their own...
    for (const browserIp of ['198.51.100.1', '198.51.100.2', '198.51.100.3']) {
      for (let i = 0; i < 3; i++) expect((await viaWeb(browserIp)).statusCode).toBe(200);
    }
    // ...and a visitor who spends it is the only one stopped.
    expect((await viaWeb('198.51.100.1')).statusCode).toBe(429);
    expect((await viaWeb('198.51.100.4')).statusCode).toBe(200);
  });

  it('cannot be claimed without the secret', async () => {
    const socket = '10.2.2.2';
    const forged = { [CLIENT_IP_HEADER_FROM_WEB]: '198.51.100.77' };
    const wrong = { ...forged, [PROXY_SECRET_HEADER]: 'a-different-secret-of-similar-length-xx' };
    // Whatever address is claimed, the budget is the caller's own.
    const statuses = [];
    for (const headers of [forged, wrong, forged, wrong]) {
      statuses.push((await health(socket, headers)).statusCode);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    // The address that was claimed was never charged.
    expect((await viaWeb('198.51.100.77', '10.3.3.3')).statusCode).toBe(200);
  });

  it('is what the edge says for callers that reach the API directly', async () => {
    const edge = (ip: string) => health('10.4.4.4', { 'cf-connecting-ip': ip });
    for (let i = 0; i < 3; i++) expect((await edge('203.0.113.50')).statusCode).toBe(200);
    expect((await edge('203.0.113.50')).statusCode).toBe(429);
    expect((await edge('203.0.113.51')).statusCode).toBe(200);
  });

  it('is recorded for the audit trail as the browser, too', async () => {
    const user = uniqueUser();
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/signup',
      remoteAddress: nextIp(),
      headers: {
        origin: TEST_ORIGIN,
        [PROXY_SECRET_HEADER]: SECRET,
        [CLIENT_IP_HEADER_FROM_WEB]: '198.51.100.99',
      },
      payload: { ...user, acceptTerms: true },
    });
    expect(res.statusCode).toBe(201);
    const { rows } = await ctx().database.pool.query(
      `SELECT ip::text AS ip FROM audit_log WHERE action = 'auth.signup' ORDER BY created_at DESC LIMIT 1`,
    );
    expect(rows[0].ip).toMatch(/^198\.51\.100\.99/);
  });
});
