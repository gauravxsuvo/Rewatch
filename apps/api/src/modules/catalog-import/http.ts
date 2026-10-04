import { ProviderError } from './types';

/** A raw provider response worth keeping briefly (`provider_fetches`). */
export interface FetchRecord {
  provider: string;
  requestKey: string;
  status: number;
  payload: unknown;
}

export interface ProviderHttpOptions {
  provider: string;
  baseUrl: string;
  headers?: Record<string, string>;
  /** Query parameters added to every request but never recorded (API keys). */
  secretParams?: Record<string, string>;
  /** Sustained request rate and burst size (token bucket). */
  ratePerSecond: number;
  burst?: number;
  timeoutMs?: number;
  /** Extra attempts for retryable failures (network, timeout, 429, 5xx). */
  retries?: number;
  /** Consecutive failed requests that open the circuit, and how long it stays open. */
  breakerThreshold?: number;
  breakerCooldownMs?: number;
  /** Test seams. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** Receives every response (success or HTTP error) for the fetch log. */
  record?: (entry: FetchRecord) => Promise<void>;
}

const MAX_RETRY_AFTER_MS = 30_000;
const RECORDED_PAYLOAD_LIMIT = 512 * 1024;

/**
 * HTTP access to one provider with the resilience every provider needs:
 * token-bucket rate limiting (providers ban abusive clients), per-attempt
 * timeouts, retries with exponential backoff + jitter for idempotent reads,
 * and a circuit breaker so a dead provider fails fast instead of piling up
 * slow requests. Failures surface as `ProviderError`s.
 */
export class ProviderHttpClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly capacity: number;
  private tokens: number;
  private lastRefill: number;
  /** Serialises token acquisition so concurrent callers queue fairly. */
  private queue: Promise<void> = Promise.resolve();
  private consecutiveFailures = 0;
  private openUntil = 0;

  constructor(private readonly options: ProviderHttpOptions) {
    this.fetchImpl = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.capacity = Math.max(1, options.burst ?? 1);
    this.tokens = this.capacity;
    this.lastRefill = this.now();
  }

  get circuitOpen(): boolean {
    return this.now() < this.openUntil;
  }

  getJson<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    return this.request<T>('GET', path, query);
  }

  /** For read-only POST APIs (GraphQL queries); retried like GETs. */
  postJson<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('POST', path, {}, body);
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    query: Record<string, string>,
    body?: unknown,
  ): Promise<T> {
    const { provider } = this.options;
    if (this.circuitOpen) {
      throw new ProviderError(provider, 'unavailable', 'circuit open after repeated failures');
    }

    const publicQuery = new URLSearchParams(query).toString();
    const requestKey = `${method} ${path}${publicQuery ? `?${publicQuery}` : ''}`;
    const url = new URL(path.replace(/^\//, ''), this.options.baseUrl.replace(/\/?$/, '/'));
    for (const [key, value] of Object.entries({ ...query, ...this.options.secretParams })) {
      url.searchParams.set(key, value);
    }

    const attempts = 1 + (this.options.retries ?? 2);
    let lastError: ProviderError | undefined;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await this.sleep(this.backoffMs(attempt, lastError));
      await this.acquireToken();
      try {
        const result = await this.attempt<T>(method, url, requestKey, body);
        this.consecutiveFailures = 0;
        return result;
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        if (!error.retryable) {
          // The provider is up and answered definitively; not a health signal.
          if (error.reason === 'not_found') this.consecutiveFailures = 0;
          throw error;
        }
        lastError = error;
      }
    }
    this.recordFailure();
    throw lastError!;
  }

  private async attempt<T>(
    method: string,
    url: URL,
    requestKey: string,
    body: unknown,
  ): Promise<T> {
    const { provider } = this.options;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...this.options.headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
        redirect: 'follow',
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new ProviderError(
        provider,
        'unavailable',
        timedOut ? 'request timed out' : 'network error',
        {
          cause: error,
        },
      );
    }

    const text = await response.text().catch(() => '');
    let payload: unknown;
    try {
      payload = text ? JSON.parse(text) : undefined;
    } catch {
      payload = undefined;
    }
    await this.options
      .record?.({
        provider,
        requestKey,
        status: response.status,
        payload: text.length <= RECORDED_PAYLOAD_LIMIT ? (payload ?? null) : null,
      })
      .catch(() => {}); // the fetch log is best-effort

    if (response.status === 404) {
      throw new ProviderError(provider, 'not_found', `${requestKey} not found`);
    }
    if (response.status === 429 || response.status >= 500) {
      const retryAfter = Number(response.headers.get('retry-after'));
      throw new ProviderError(provider, 'unavailable', `${requestKey} → ${response.status}`, {
        retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
      });
    }
    if (!response.ok) {
      throw new ProviderError(provider, 'invalid_response', `${requestKey} → ${response.status}`);
    }
    if (payload === undefined) {
      throw new ProviderError(provider, 'invalid_response', `${requestKey} returned no JSON`);
    }
    return payload as T;
  }

  /** Exponential backoff with full jitter; honours Retry-After (capped). */
  private backoffMs(attempt: number, error: ProviderError | undefined): number {
    if (error?.retryAfterMs !== undefined) return Math.min(error.retryAfterMs, MAX_RETRY_AFTER_MS);
    const ceiling = Math.min(250 * 2 ** attempt, 8_000);
    return Math.round(ceiling / 2 + (this.random() * ceiling) / 2);
  }

  private recordFailure() {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= (this.options.breakerThreshold ?? 5)) {
      // Half-open after the cooldown: the next request is a trial; one more
      // failure re-opens immediately because the counter stays at the threshold.
      this.openUntil = this.now() + (this.options.breakerCooldownMs ?? 60_000);
      this.consecutiveFailures = (this.options.breakerThreshold ?? 5) - 1;
    }
  }

  private acquireToken(): Promise<void> {
    const next = this.queue.then(async () => {
      for (;;) {
        const now = this.now();
        const elapsed = (now - this.lastRefill) / 1000;
        this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.options.ratePerSecond);
        this.lastRefill = now;
        if (this.tokens >= 1) {
          this.tokens -= 1;
          return;
        }
        await this.sleep(Math.ceil(((1 - this.tokens) / this.options.ratePerSecond) * 1000));
      }
    });
    this.queue = next.catch(() => {});
    return next;
  }
}
