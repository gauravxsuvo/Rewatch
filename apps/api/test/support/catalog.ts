import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from './app';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'providers');

/** A provider response sample from `test/fixtures/providers`. */
export function providerFixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8')) as T;
}

/**
 * A `fetch` that serves canned JSON by request path (method + pathname), and
 * 404s anything else. Records every URL it was asked for.
 */
export function cannedFetch(routes: Record<string, unknown>) {
  const requests: URL[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url);
    const key = `${init?.method ?? 'GET'} ${url.pathname}`;
    const body = routes[key];
    return body === undefined
      ? new Response(JSON.stringify({ status_message: 'not found' }), { status: 404 })
      : new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
  }) as typeof fetch;
  return { fetch: impl, requests };
}

/** Loads the fixture catalog into the test database (idempotent). */
export async function seedCatalog(ctx: () => TestContext) {
  return ctx().app.services.catalogImport.seedFixtures();
}

/** The id of a slugged work, for tests that need one. */
export async function mediaId(ctx: () => TestContext, kind: string, slug: string): Promise<string> {
  const { rows } = await ctx().database.pool.query<{ id: string }>(
    'SELECT id FROM media WHERE kind = $1 AND slug = $2',
    [kind, slug],
  );
  if (!rows[0]) throw new Error(`no ${kind} ${slug}`);
  return rows[0].id;
}
