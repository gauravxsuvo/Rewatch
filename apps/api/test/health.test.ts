import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createDatabase } from '../src/db/client';
import { InlineJobQueue } from '../src/jobs/inline';
import { testConfig, useTestApp } from './support/app';

const ctx = useTestApp();

describe('GET /v1/health', () => {
  it('reports liveness and version', async () => {
    const res = await ctx().app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', version: ctx().config.version });
    expect(typeof res.json().uptimeSeconds).toBe('number');
  });
});

describe('GET /v1/health/ready', () => {
  it('is ready when the database is reachable', async () => {
    const res = await ctx().app.inject({ method: 'GET', url: '/v1/health/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ready', checks: { database: { ok: true } } });
  });

  it('returns 503 unavailable when the database is down', async () => {
    // Port 1 is never a Postgres server: connection fails fast.
    const database = createDatabase({
      url: 'postgres://rewatch:rewatch@127.0.0.1:1/none',
      poolMax: 1,
    });
    const app = await buildApp({
      config: testConfig('postgres://rewatch:rewatch@127.0.0.1:1/none'),
      database,
      jobs: new InlineJobQueue(),
      logger: false,
    });
    try {
      const res = await app.inject({ method: 'GET', url: '/v1/health/ready' });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('unavailable');
    } finally {
      await app.close();
      await database.close();
    }
  });
});

describe('OpenAPI', () => {
  it('serves the generated spec including health routes', async () => {
    const res = await ctx().app.inject({ method: 'GET', url: '/v1/docs/json' });
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/v1/health', '/v1/health/ready']),
    );
  });
});
