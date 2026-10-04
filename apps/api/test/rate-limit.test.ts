import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';

const ctx = useTestApp({ config: { rateLimit: { max: 3, windowMs: 60_000 } } });

describe('global rate limit', () => {
  it('returns 429 rate_limited with Retry-After once the budget is spent', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await ctx().app.inject({
        method: 'GET',
        url: '/v1/health',
        remoteAddress: '203.0.113.7',
      });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([200, 200, 200]);

    const limited = await ctx().app.inject({
      method: 'GET',
      url: '/v1/health',
      remoteAddress: '203.0.113.7',
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.json().error.code).toBe('rate_limited');
    expect(limited.json().error.details.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('tracks clients independently', async () => {
    const res = await ctx().app.inject({
      method: 'GET',
      url: '/v1/health',
      remoteAddress: '198.51.100.9',
    });
    expect(res.statusCode).toBe(200);
  });

  it('rate limits unknown routes too (no free 404 probing)', async () => {
    for (let i = 0; i < 3; i++) {
      await ctx().app.inject({ method: 'GET', url: '/v1/nope', remoteAddress: '192.0.2.44' });
    }
    const res = await ctx().app.inject({
      method: 'GET',
      url: '/v1/nope',
      remoteAddress: '192.0.2.44',
    });
    expect(res.statusCode).toBe(429);
  });
});
