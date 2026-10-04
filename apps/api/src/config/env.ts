import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CATALOG_PROVIDERS } from '@rewatch/contracts';
import { z } from 'zod';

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
  APP_VERSION: z.string().default('0.1.0'),
  /** Public URL of the web app; used to build links in emails. */
  PUBLIC_WEB_URL: z.url().default('http://localhost:3000'),
  EMAIL_DRIVER: z.enum(['console', 'smtp']).default('console'),
  /** e.g. `smtps://user:pass@smtp.example.com:465` (required when EMAIL_DRIVER=smtp). */
  SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
  EMAIL_FROM: z.string().min(3).default('Rewatch <no-reply@rewatch.local>'),
  /** Keep 'false' only for local HTTP development; forced on in production. */
  SESSION_COOKIE_SECURE: booleanString.optional(),
  /** Directory for uploaded files (local-disk storage driver). */
  STORAGE_DIR: z.string().trim().min(1).default('.data/uploads'),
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
  if (env.NODE_ENV === 'production' && env.EMAIL_DRIVER !== 'smtp') {
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_DRIVER'],
      message: 'Must be "smtp" in production (the console driver only logs emails)',
    });
  }
});

export type Env = z.infer<typeof envSchema>;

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
  storage: { driver: 'local'; dir: string };
}

export interface CatalogConfig {
  providers: Array<(typeof CATALOG_PROVIDERS)[number]>;
  tmdbApiKey?: string;
  musicBrainzUserAgent?: string;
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
    storage: { driver: 'local', dir: env.STORAGE_DIR },
    catalog: {
      providers: [...new Set(env.CATALOG_PROVIDERS)],
      tmdbApiKey: env.TMDB_API_KEY,
      musicBrainzUserAgent: env.MUSICBRAINZ_USER_AGENT,
    },
  };
}

function sessionConfig(env: Env): SessionConfig {
  const secureCookie = env.NODE_ENV === 'production' || (env.SESSION_COOKIE_SECURE ?? false);
  return {
    // The __Host- prefix makes browsers refuse the cookie unless it is Secure,
    // host-only and Path=/ — it cannot be planted by a sibling subdomain.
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
