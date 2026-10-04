import { describe, expect, it } from 'vitest';
import { ProviderHttpClient, type FetchRecord, type ProviderHttpOptions } from './http';
import { ProviderError } from './types';

type Reply =
  { status: number; body?: unknown; headers?: Record<string, string> } | 'network' | 'timeout';

/** A client with a scripted fetch and a virtual clock (sleeps advance time instantly). */
function setup(replies: Reply[], options: Partial<ProviderHttpOptions> = {}) {
  let now = 1_000_000;
  const sleeps: number[] = [];
  const urls: string[] = [];
  const records: FetchRecord[] = [];
  const queue = [...replies];
  const client = new ProviderHttpClient({
    provider: 'test',
    baseUrl: 'https://provider.example/api',
    ratePerSecond: 10,
    burst: 10,
    retries: 2,
    breakerThreshold: 2,
    breakerCooldownMs: 60_000,
    now: () => now,
    random: () => 0.5,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    record: async (entry) => {
      records.push(entry);
    },
    fetch: (async (input: string | URL | Request) => {
      urls.push(String(input));
      const reply = queue.shift() ?? { status: 200, body: { ok: true } };
      if (reply === 'network') throw new TypeError('fetch failed');
      if (reply === 'timeout') throw new DOMException('The operation timed out', 'TimeoutError');
      return new Response(reply.body === undefined ? '' : JSON.stringify(reply.body), {
        status: reply.status,
        headers: reply.headers,
      });
    }) as typeof fetch,
    ...options,
  });
  return { client, sleeps, urls, records, advance: (ms: number) => (now += ms) };
}

describe('ProviderHttpClient', () => {
  it('returns JSON and records the response without secrets', async () => {
    const { client, urls, records } = setup([{ status: 200, body: { id: 1 } }], {
      secretParams: { api_key: 'SECRET' },
    });
    await expect(client.getJson('/3/movie/1', { language: 'en' })).resolves.toEqual({ id: 1 });
    expect(urls[0]).toBe('https://provider.example/api/3/movie/1?language=en&api_key=SECRET');
    expect(records).toEqual([
      {
        provider: 'test',
        requestKey: 'GET /3/movie/1?language=en',
        status: 200,
        payload: { id: 1 },
      },
    ]);
  });

  it('retries transient failures with backoff, then succeeds', async () => {
    const { client, sleeps } = setup([
      'network',
      { status: 503 },
      { status: 200, body: { ok: 1 } },
    ]);
    await expect(client.getJson('/x')).resolves.toEqual({ ok: 1 });
    expect(sleeps).toHaveLength(2);
    expect(sleeps[1]!).toBeGreaterThan(sleeps[0]!);
  });

  it('honours Retry-After on 429', async () => {
    const { client, sleeps } = setup([
      { status: 429, headers: { 'retry-after': '3' } },
      { status: 200, body: {} },
    ]);
    await client.getJson('/x');
    expect(sleeps).toContain(3000);
  });

  it('reports timeouts as unavailable after exhausting retries', async () => {
    const { client, urls } = setup(['timeout', 'timeout', 'timeout']);
    const error = await client.getJson('/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ reason: 'unavailable', retryable: true });
    expect((error as Error).message).toMatch(/timed out/);
    expect(urls).toHaveLength(3);
  });

  it('does not retry a 404 or a 4xx', async () => {
    const notFound = setup([{ status: 404 }]);
    await expect(notFound.client.getJson('/x')).rejects.toMatchObject({ reason: 'not_found' });
    expect(notFound.urls).toHaveLength(1);

    const unauthorized = setup([{ status: 401 }]);
    await expect(unauthorized.client.getJson('/x')).rejects.toMatchObject({
      reason: 'invalid_response',
      retryable: false,
    });
    expect(unauthorized.urls).toHaveLength(1);
  });

  it('rejects non-JSON success bodies', async () => {
    const { client } = setup([{ status: 200 }]);
    await expect(client.getJson('/x')).rejects.toMatchObject({ reason: 'invalid_response' });
  });

  it('opens the circuit after repeated failures, fails fast, then half-opens', async () => {
    const failing: Reply[] = Array.from({ length: 6 }, () => ({ status: 500 }));
    const { client, urls, advance } = setup(failing, { retries: 0 });
    await expect(client.getJson('/x')).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(client.getJson('/x')).rejects.toMatchObject({ reason: 'unavailable' });
    expect(client.circuitOpen).toBe(true);

    const calls = urls.length;
    await expect(client.getJson('/x')).rejects.toThrow(/circuit open/);
    expect(urls).toHaveLength(calls); // no request was made

    advance(60_000);
    expect(client.circuitOpen).toBe(false);
    // The trial request fails: the circuit re-opens immediately.
    await expect(client.getJson('/x')).rejects.toMatchObject({ reason: 'unavailable' });
    expect(client.circuitOpen).toBe(true);
  });

  it('closes the circuit again once the provider recovers', async () => {
    const { client, advance } = setup(
      [{ status: 500 }, { status: 500 }, { status: 200, body: {} }],
      {
        retries: 0,
      },
    );
    await client.getJson('/x').catch(() => {});
    await client.getJson('/x').catch(() => {});
    advance(60_000);
    await expect(client.getJson('/x')).resolves.toEqual({});
    expect(client.circuitOpen).toBe(false);
  });

  it('rate limits with a token bucket', async () => {
    const { client, sleeps } = setup([], { ratePerSecond: 2, burst: 2 });
    for (let i = 0; i < 4; i++) await client.getJson('/x');
    // Two requests ride the burst; the next two wait ~500 ms each.
    expect(sleeps).toEqual([500, 500]);
  });

  it('sends GraphQL queries as JSON POSTs', async () => {
    let seen: RequestInit | undefined;
    const { client } = setup([], {
      fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
        seen = init;
        return new Response(JSON.stringify({ data: {} }), { status: 200 });
      }) as typeof fetch,
    });
    await client.postJson('/', { query: '{ x }' });
    expect(seen?.method).toBe('POST');
    expect(seen?.body).toBe('{"query":"{ x }"}');
    expect((seen?.headers as Record<string, string>)['content-type']).toBe('application/json');
  });
});
