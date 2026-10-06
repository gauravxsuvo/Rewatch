import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CATALOG_PROVIDERS } from '@rewatch/contracts';
import { z } from 'zod';
import pkg from '../../package.json';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

/**
 * `TRUST_PROXY`: `true`/`false`, a hop count, or a comma-separated list of
 * trusted proxy addresses/CIDRs (`loopback`, `10.0.0.0/8` …). Only trust
 * proxies you control: the client IP drives rate limits and login throttling.
 */
const trustProxy = z
  .string()
  .trim()
  .transform((value, ctx): boolean | number | string => {
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0' || value === '') return false;
    if (/^\d+$/.test(value)) return Number(value);
    if (/^[\w.:/,\s-]+$/.test(value)) return value;
    ctx.addIssue({
      code: 'custom',
      message: 'Expected true, false, a hop count or an address list',
    });
    return z.NEVER;
  });

/** A value pasted from a `.env` file keeps its quotes where the hosting platform's env format has none. */
const unquoted = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, '$2');

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url()).min(1)),
  TRUST_PROXY: trustProxy.default(false),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  /** Reported by `/v1/health`; defaults to the version this build was cut as. */
  APP_VERSION: z.string().default(pkg.version),
  /** Public URL of the web app; used to build links in emails. */
  PUBLIC_WEB_URL: z.url().default('http://localhost:3000'),
  EMAIL_DRIVER: z.enum(['console', 'smtp']).default('console'),
  /** e.g. `smtps://user:pass@smtp.example.com:465` (required when EMAIL_DRIVER=smtp). */
  SMTP_URL: z.preprocess(
    (value) => (typeof value === 'string' ? unquoted(value) : value),
    z.url({ protocol: /^smtps?$/ }).optional(),
  ),
  /** `Name <address>` or just an address; most SMTP servers insist it is the mailbox that signs in. */
  EMAIL_FROM: z
    .string()
    .transform(unquoted)
    .pipe(
      z
        .string()
        .regex(
          /^(?:[^<>@]*<[^<>\s@]+@[^<>\s@]+>|[^<>\s@]+@[^<>\s@]+)$/,
          'Expected `Name <address@example.com>` or an address',
        ),
    )
    .default('Rewatch <no-reply@rewatch.local>'),
  /** Keep 'false' only for local HTTP development; forced on in production. */
  SESSION_COOKIE_SECURE: booleanString.optional(),
  /** Where uploads live. Unset: `s3` when `S3_BUCKET` is set, else local disk. */
  STORAGE_DRIVER: z.enum(['local', 's3']).optional(),
  /** Directory for uploaded files (local-disk storage driver). */
  STORAGE_DIR: z.string().trim().min(1).default('.data/uploads'),
  /** S3-compatible object storage (the names Portways' storage add-on injects). */
  S3_ENDPOINT: z.url().optional(),
  /** In-cluster address, used in preference to `S3_ENDPOINT` (faster, no size cap). */
  S3_INTERNAL_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().trim().min(1).default('auto'),
  S3_BUCKET: z.string().trim().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
  S3_FORCE_PATH_STYLE: booleanString.optional(),
  /** Key prefix inside the bucket (a preview deployment's scope, e.g. `preview/pr-42/`). */
  S3_PREFIX: z.string().trim().optional(),
  /**
   * Public address of a CDN in front of the bucket (Portways: `https://cdn.rewatch.cc`). Set, the API
   * keeps uploads under `S3_CDN_KEY_PREFIX` (the part of the bucket the CDN serves) and hands out
   * links on this address instead of serving the bytes itself. Ignored when `S3_PREFIX` is set.
   */
  S3_CDN_URL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.url({ protocol: /^https$/ }).optional(),
  ),
  /** The folder of the bucket the CDN serves (blank or unset: `public/`). */
  S3_CDN_KEY_PREFIX: z.string().trim().optional(),
  /**
   * Shared with the web server: a request carrying it is believed about the browser's
   * address (see `lib/client-ip.ts`). At least 32 random characters.
   */
  PROXY_SECRET: z.string().min(32).max(256).optional(),
  /** Header an edge in front of the API fills with the real client address (`cf-connecting-ip`). */
  CLIENT_IP_HEADER: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9-]*$/, 'Expected a header name')
    .optional(),
  /** Run the background worker inside the API process (one container does both). */
  RUN_WORKER: booleanString.optional(),
  /** Verified accounts with these addresses are made admins (never demoted). */
  ADMIN_EMAILS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.email())),
  /** Enqueue a starter set of well-known works while the catalog is nearly empty. */
  CATALOG_BOOTSTRAP: booleanString.optional(),
  /** Ask the music store for each album's lyrics marking and store id when it is imported (default on). */
  CATALOG_MUSIC_ENRICH: booleanString.optional(),
  /** Look up the music services an album or song is on when its page is opened (default: on with MusicBrainz). */
  CATALOG_MUSIC_LINKS: booleanString.optional(),
  /** A Spotify app's client id and secret: with both, an album's or song's Spotify page is found (the catalogue is read, nobody signs in). */
  SPOTIFY_CLIENT_ID: z.string().trim().min(1).optional(),
  SPOTIFY_CLIENT_SECRET: z.string().trim().min(1).optional(),
  /** Key for the link lookup that knows every music service (without one, links come from the store and Deezer, and the rest are searches). */
  SONGLINK_API_KEY: z.string().trim().min(1).optional(),
  /** Enabled metadata providers, comma separated (`fixture` works offline). */
  CATALOG_PROVIDERS: z
    .string()
    .default('fixture')
    .transform((value) =>
      value
        .split(',')
        .map((provider) => provider.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(CATALOG_PROVIDERS)).min(1)),
  /** TMDB v3 API key or v4 read-access token (required when `tmdb` is enabled). */
  TMDB_API_KEY: z.string().trim().min(16).optional(),
  /** MusicBrainz requires an identifying User-Agent: `AppName/version (contact)`. */
  MUSICBRAINZ_USER_AGENT: z
    .string()
    .trim()
    .regex(/^\S+\/\S+ \(.+\)$/, 'Expected "AppName/1.0 (contact-url-or-email)"')
    .optional(),
});

const envSchema = baseEnvSchema.superRefine((env, ctx) => {
  if (env.EMAIL_DRIVER === 'smtp' && !env.SMTP_URL) {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_URL'],
      message: 'Required when EMAIL_DRIVER=smtp',
    });
  }
  if (env.CATALOG_PROVIDERS.includes('tmdb') && !env.TMDB_API_KEY) {
    ctx.addIssue({
      code: 'custom',
      path: ['TMDB_API_KEY'],
      message: 'Required when CATALOG_PROVIDERS includes tmdb',
    });
  }
  if (env.CATALOG_PROVIDERS.includes('musicbrainz') && !env.MUSICBRAINZ_USER_AGENT) {
    ctx.addIssue({
      code: 'custom',
      path: ['MUSICBRAINZ_USER_AGENT'],
      message: 'Required when CATALOG_PROVIDERS includes musicbrainz',
    });
  }
  if (!env.SPOTIFY_CLIENT_ID !== !env.SPOTIFY_CLIENT_SECRET) {
    ctx.addIssue({
      code: 'custom',
      path: [env.SPOTIFY_CLIENT_ID ? 'SPOTIFY_CLIENT_SECRET' : 'SPOTIFY_CLIENT_ID'],
      message: 'SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET are set together',
    });
  }
  const storage = storageDriver(env);
  if (storage === 's3') {
    for (const [name, value] of [
      ['S3_BUCKET', env.S3_BUCKET],
      ['S3_ACCESS_KEY_ID', env.S3_ACCESS_KEY_ID],
      ['S3_SECRET_ACCESS_KEY', env.S3_SECRET_ACCESS_KEY],
    ] as const) {
      if (!value) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'Required for S3 storage' });
      }
    }
    if (!env.S3_ENDPOINT && !env.S3_INTERNAL_ENDPOINT) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_ENDPOINT'],
        message: 'Required for S3 storage (or S3_INTERNAL_ENDPOINT)',
      });
    }
  }
  if (env.S3_CDN_URL && storage === 'local') {
    ctx.addIssue({
      code: 'custom',
      path: ['S3_CDN_URL'],
      message: 'Needs S3 storage: a CDN cannot serve files kept on the container disk',
    });
  }
  if (env.NODE_ENV === 'production' && storage === 'local' && env.STORAGE_DRIVER !== 'local') {
    ctx.addIssue({
      code: 'custom',
      path: ['S3_BUCKET'],
      message:
        "Uploads must survive a redeploy: link the S3 storage add-on (the S3_* variables), or set STORAGE_DRIVER=local to keep them on this container's disk",
    });
  }
  if (env.NODE_ENV === 'production' && env.EMAIL_DRIVER !== 'smtp') {
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_DRIVER'],
      message: 'Must be "smtp" in production (the console driver only logs emails)',
    });
  }
});

export type Env = z.infer<typeof envSchema>;

function storageDriver(env: Env): 'local' | 's3' {
  return env.STORAGE_DRIVER ?? (env.S3_BUCKET ? 's3' : 'local');
}

export interface AppConfig {
  env: Env['NODE_ENV'];
  isProduction: boolean;
  host: string;
  port: number;
  version: string;
  logLevel: Env['LOG_LEVEL'];
  database: { url: string; poolMax: number };
  webOrigins: string[];
  trustProxy: boolean | number | string;
  rateLimit: { max: number; windowMs: number };
  publicWebUrl: string;
  email: { driver: 'console' | 'smtp'; smtpUrl?: string; from: string };
  session: SessionConfig;
  catalog: CatalogConfig;
  storage: StorageConfig;
  /** How the real client address is found behind the web server and the edge (`lib/client-ip.ts`). */
  clientIp: { proxySecret?: string; header?: string };
  /** Run the worker inside this process. */
  runWorker: boolean;
  adminEmails: string[];
  catalogBootstrap: boolean;
}

export type StorageConfig =
  | { driver: 'local'; dir: string }
  | {
      driver: 's3';
      endpoint: string;
      region: string;
      bucket: string;
      accessKeyId: string;
      secretAccessKey: string;
      forcePathStyle: boolean;
      /** Empty, or ends with `/`. */
      prefix: string;
      /**
       * Where a CDN serves the bucket's files from (no trailing `/`), or null to serve them
       * through `GET /v1/files/*`. Links are `<publicBaseUrl>/<key>`: the CDN's root is `prefix`.
       */
      publicBaseUrl: string | null;
    };

export interface CatalogConfig {
  providers: Array<(typeof CATALOG_PROVIDERS)[number]>;
  tmdbApiKey?: string;
  musicBrainzUserAgent?: string;
  /** Ask the music store about each imported album (lyrics marking, store id). */
  musicEnrichment?: boolean;
  /** Look up the music services an album or song is on (an outside lookup, cached for two weeks). */
  musicLinks?: boolean;
  songLinkApiKey?: string;
  /** Credentials of a Spotify app (client credentials flow). */
  spotify?: { clientId: string; clientSecret: string };
}

export interface SessionConfig {
  cookieName: string;
  secureCookie: boolean;
  /** Sliding: a session unused for this long expires. */
  idleTtlMs: number;
  /** Absolute: no session outlives this, however active. */
  absoluteTtlMs: number;
}

const DAY_MS = 86_400_000;

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n  ${issues.join('\n  ')}`);
    this.name = 'ConfigError';
  }
}

/** Parses and validates configuration. Throws `ConfigError` listing every invalid variable. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  const env = result.data;
  return {
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    host: env.HOST,
    port: env.PORT,
    version: env.APP_VERSION,
    logLevel: env.LOG_LEVEL,
    database: { url: env.DATABASE_URL, poolMax: env.DATABASE_POOL_MAX },
    webOrigins: env.WEB_ORIGINS,
    trustProxy: env.TRUST_PROXY,
    rateLimit: { max: env.RATE_LIMIT_MAX, windowMs: 60_000 },
    publicWebUrl: env.PUBLIC_WEB_URL.replace(/\/+$/, ''),
    email: { driver: env.EMAIL_DRIVER, smtpUrl: env.SMTP_URL, from: env.EMAIL_FROM },
    session: sessionConfig(env),
    storage: storageConfig(env),
    clientIp: { proxySecret: env.PROXY_SECRET, header: env.CLIENT_IP_HEADER },
    runWorker: env.RUN_WORKER ?? false,
    adminEmails: [...new Set(env.ADMIN_EMAILS)],
    catalogBootstrap: env.CATALOG_BOOTSTRAP ?? false,
    catalog: {
      providers: [...new Set(env.CATALOG_PROVIDERS)],
      tmdbApiKey: env.TMDB_API_KEY,
      musicBrainzUserAgent: env.MUSICBRAINZ_USER_AGENT,
      musicEnrichment: env.CATALOG_MUSIC_ENRICH ?? true,
      musicLinks: env.CATALOG_MUSIC_LINKS ?? env.CATALOG_PROVIDERS.includes('musicbrainz'),
      songLinkApiKey: env.SONGLINK_API_KEY,
      spotify:
        env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET
          ? { clientId: env.SPOTIFY_CLIENT_ID, clientSecret: env.SPOTIFY_CLIENT_SECRET }
          : undefined,
    },
  };
}

function storageConfig(env: Env): StorageConfig {
  if (storageDriver(env) === 'local') return { driver: 'local', dir: env.STORAGE_DIR };
  // The in-cluster address has no size cap and skips the edge; validation guarantees one exists.
  const endpoint = (env.S3_INTERNAL_ENDPOINT ?? env.S3_ENDPOINT)!;
  const scope = keyFolder(env.S3_PREFIX);
  // An isolated scope (a preview deployment) is not under the folder the CDN serves, so it
  // keeps serving its own files through the API.
  const cdn = env.S3_CDN_URL && !scope ? env.S3_CDN_URL.replace(/\/+$/, '') : null;
  return {
    driver: 's3',
    endpoint,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET!,
    accessKeyId: env.S3_ACCESS_KEY_ID!,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
    forcePathStyle: env.S3_FORCE_PATH_STYLE ?? true,
    prefix: cdn ? keyFolder(env.S3_CDN_KEY_PREFIX || 'public') : scope,
    publicBaseUrl: cdn,
  };
}

/** A folder inside the bucket as a key prefix: no leading slash, one trailing slash, or empty. */
function keyFolder(value: string | undefined): string {
  const folder = (value ?? '').replace(/^\/+/, '').replace(/\/+$/, '');
  return folder ? `${folder}/` : '';
}

function sessionConfig(env: Env): SessionConfig {
  const secureCookie = env.NODE_ENV === 'production' || (env.SESSION_COOKIE_SECURE ?? false);
  return {
    // The __Host- prefix makes browsers refuse the cookie unless it is Secure,
    // host-only and Path=/, so it cannot be planted by a sibling subdomain.
    cookieName: secureCookie ? '__Host-rewatch_session' : 'rewatch_session',
    secureCookie,
    idleTtlMs: 30 * DAY_MS,
    absoluteTtlMs: 180 * DAY_MS,
  };
}

/**
 * Loads the nearest `.env` walking up from the working directory (npm workspace
 * scripts run inside `apps/api`, the file lives at the repository root).
 * Development convenience only: real environment variables always win and a
 * missing file is fine.
 */
export function loadDotEnv(start = process.cwd()): void {
  let dir = resolve(start);
  for (;;) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}
