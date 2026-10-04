import { TEST_ORIGIN, type TestContext } from './app';
import { browser, type SignedUpUser } from './auth';

/**
 * A tiny HTTP client over `app.inject` for one user (or anonymous). Each user
 * is its own client IP, as per-IP rate limits apply to most routes.
 */
export function clientFor(ctx: () => TestContext) {
  return function as(user: SignedUpUser | null) {
    const headers = user ? browser(user.cookie) : { origin: TEST_ORIGIN };
    const remoteAddress = user?.ip ?? '127.0.0.1';
    const send = (
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      url: string,
      body?: unknown,
    ) =>
      ctx().app.inject({
        method,
        url,
        headers,
        remoteAddress,
        ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
      });
    return {
      get: (url: string) => send('GET', url),
      post: (url: string, body?: unknown) => send('POST', url, body),
      put: (url: string, body: unknown) => send('PUT', url, body),
      patch: (url: string, body: unknown) => send('PATCH', url, body),
      del: (url: string) => send('DELETE', url),
    };
  };
}

/** Runs SQL against the test database and returns the rows. */
export function sqlFor(ctx: () => TestContext) {
  return <R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ) =>
    ctx()
      .database.pool.query<R>(text, params)
      .then((result) => result.rows);
}
