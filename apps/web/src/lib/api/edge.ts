import { isIP } from 'node:net';

/**
 * Who is on the other end of the connection, as far as the API is concerned.
 *
 * The API sees every browser request and every server-side render as coming from this
 * server, so without help the whole site would share one address — and one rate limit.
 * Behind the platform's edge (Cloudflare) the address of the visitor is in a header the
 * edge fills in itself (`CLIENT_IP_HEADER=cf-connecting-ip`); we pass it on, signed with
 * the secret both servers share (`PROXY_SECRET`), so the API believes it from us and
 * from nobody else. See `apps/api/src/lib/client-ip.ts`.
 *
 * Nothing the browser sent is passed on as it came: the headers that carry an address
 * are always rebuilt here.
 */

/** Headers that say where a request came from; whatever a visitor sent in them is dropped. */
export const ADDRESS_HEADERS = [
  'x-forwarded-for',
  'x-real-ip',
  'x-rewatch-client-ip',
  'x-rewatch-proxy-secret',
] as const;

type Environment = Record<string, string | undefined>;

/** The visitor's address, or undefined when it cannot be told (then the API falls back to ours). */
export function visitorAddress(
  incoming: Headers,
  env: Environment = process.env,
): string | undefined {
  const trusted = env.CLIENT_IP_HEADER?.trim().toLowerCase();
  // Without a trusted edge header (local development) take the first hop of X-Forwarded-For.
  const raw = trusted ? incoming.get(trusted) : incoming.get('x-forwarded-for')?.split(',')[0];
  const address = raw?.trim();
  return address && isIP(address) ? address : undefined;
}

/** What to tell the API about the visitor. Empty when we do not know. */
export function addressHeaders(
  incoming: Headers,
  env: Environment = process.env,
): Record<string, string> {
  const address = visitorAddress(incoming, env);
  if (!address) return {};
  const secret = env.PROXY_SECRET;
  return {
    // Honoured by an API that trusts this server through TRUST_PROXY (development).
    'x-forwarded-for': address,
    ...(secret ? { 'x-rewatch-client-ip': address, 'x-rewatch-proxy-secret': secret } : {}),
  };
}

export class ApiAddressError extends Error {
  constructor() {
    // The value itself is not repeated: a setting put in the wrong field may be a secret.
    super(
      'API_INTERNAL_URL is not a web address. Set it to the full address of the API, e.g. https://api.rewatch.cc',
    );
    this.name = 'ApiAddressError';
  }
}

/** Where the API is. Read when needed, so one image runs against any environment. */
export function apiBaseUrl(env: Environment = process.env): string {
  const raw = (env.API_INTERNAL_URL ?? 'http://localhost:4000').trim().replace(/\/+$/, '');
  try {
    if (/^https?:$/.test(new URL(raw).protocol)) return raw;
  } catch {
    // falls through
  }
  throw new ApiAddressError();
}
