import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { AppError, conflict } from '../src/lib/errors';
import { TEST_ORIGIN, useTestApp } from './support/app';

/** Test-only routes exercising validation and error mapping through the real app stack. */
const ctx = useTestApp({
  configure: (v1) => {
    const app = v1.withTypeProvider<ZodTypeProvider>();
    app.post(
      '/__test/echo',
      {
        schema: {
          body: z.object({ username: z.string().min(3), age: z.number().int().optional() }),
          querystring: z.object({ mode: z.enum(['a', 'b']).optional() }),
          response: { 200: z.object({ username: z.string() }) },
        },
      },
      async (request) => ({ username: request.body.username }),
    );
    app.get('/__test/conflict', async () => {
      throw conflict('username_taken', 'That username is taken');
    });
    app.get('/__test/crash', async () => {
      throw new Error('secret internal detail');
    });
    app.get(
      '/__test/leaky',
      { schema: { response: { 200: z.object({ id: z.string() }) } } },
      // Violates its response schema on purpose.
      async () => ({ id: 123 }) as unknown as { id: string },
    );
  },
});

describe('error envelope', () => {
  it('returns 404 not_found with request id for unknown routes', async () => {
    const res = await ctx().app.inject({ method: 'GET', url: '/v1/does-not-exist?x=1' });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.error.code).toBe('not_found');
    expect(body.error.message).toBe('Route GET /v1/does-not-exist not found');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('returns 400 validation_failed with field paths', async () => {
    // Fastify validates one request part at a time; every issue in that part is reported.
    const bodyRes = await ctx().app.inject({
      method: 'POST',
      url: '/v1/__test/echo',
      payload: { username: 'ab', age: 1.5 },
    });
    expect(bodyRes.statusCode).toBe(400);
    expect(bodyRes.json().error.code).toBe('validation_failed');
    const paths = bodyRes.json().error.details.fields.map((f: { path: string }) => f.path);
    expect(paths).toEqual(['body.username', 'body.age']);

    const queryRes = await ctx().app.inject({
      method: 'POST',
      url: '/v1/__test/echo?mode=z',
      payload: { username: 'gaurav' },
    });
    expect(queryRes.statusCode).toBe(400);
    expect(queryRes.json().error.details.fields).toEqual([
      { path: 'querystring.mode', message: expect.any(String) },
    ]);
  });

  it('passes valid requests through', async () => {
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/__test/echo',
      payload: { username: 'gaurav' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ username: 'gaurav' });
  });

  it('returns 400 bad_request for malformed JSON', async () => {
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/__test/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{"username": ',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('bad_request');
  });

  it('returns 415 for non-JSON bodies', async () => {
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/__test/echo',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'username=gaurav',
    });
    expect(res.statusCode).toBe(415);
    expect(res.json().error.code).toBe('unsupported_media_type');
  });

  it('returns 413 for oversized bodies', async () => {
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/__test/echo',
      payload: { username: 'x'.repeat(600 * 1024) },
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('payload_too_large');
  });

  it('maps AppError to its status and domain code', async () => {
    const res = await ctx().app.inject({ method: 'GET', url: '/v1/__test/conflict' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({
      code: 'username_taken',
      message: 'That username is taken',
    });
  });

  it('hides internal error details behind a generic 500', async () => {
    const res = await ctx().app.inject({ method: 'GET', url: '/v1/__test/crash' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toMatchObject({
      code: 'internal_error',
      message: 'Internal server error',
    });
    expect(res.body).not.toContain('secret internal detail');
  });

  it('never leaks responses that violate their schema', async () => {
    const res = await ctx().app.inject({ method: 'GET', url: '/v1/__test/leaky' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('internal_error');
  });

  it('AppError carries status and code', () => {
    const error = new AppError(418, 'teapot', 'short and stout');
    expect(error).toBeInstanceOf(Error);
    expect(error.statusCode).toBe(418);
  });
});

describe('request ids', () => {
  it('echoes a safe client-supplied request id', async () => {
    const res = await ctx().app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': 'client-req-123456' },
    });
    expect(res.headers['x-request-id']).toBe('client-req-123456');
  });

  it('replaces unsafe request ids', async () => {
    const res = await ctx().app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': 'bad id\nwith newline' },
    });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('security headers & CORS', () => {
  it('sets hardening headers and a locked-down CSP on API responses', async () => {
    const res = await ctx().app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows credentialed CORS only for allow-listed origins', async () => {
    const allowed = await ctx().app.inject({
      method: 'OPTIONS',
      url: '/v1/health',
      headers: { origin: TEST_ORIGIN, 'access-control-request-method': 'GET' },
    });
    expect(allowed.headers['access-control-allow-origin']).toBe(TEST_ORIGIN);
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const denied = await ctx().app.inject({
      method: 'OPTIONS',
      url: '/v1/health',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' },
    });
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
