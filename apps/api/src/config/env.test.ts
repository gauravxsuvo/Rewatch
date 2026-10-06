import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './env';

const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' };

describe('loadConfig', () => {
  it('applies defaults', () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      env: 'development',
      isProduction: false,
      port: 4000,
      webOrigins: ['http://localhost:3000'],
      trustProxy: false,
      rateLimit: { max: 300, windowMs: 60_000 },
      publicWebUrl: 'http://localhost:3000',
      email: { driver: 'console' },
      session: { cookieName: 'rewatch_session', secureCookie: false },
    });
  });

  it('parses lists and booleans', () => {
    const config = loadConfig({
      ...base,
      WEB_ORIGINS: 'https://rewatch.cc, https://www.rewatch.cc',
      TRUST_PROXY: 'true',
      NODE_ENV: 'production',
      EMAIL_DRIVER: 'smtp',
      SMTP_URL: 'smtps://user:pass@smtp.example.com:465',
      STORAGE_DRIVER: 'local',
      PUBLIC_WEB_URL: 'https://rewatch.cc/',
    });
    expect(config.webOrigins).toEqual(['https://rewatch.cc', 'https://www.rewatch.cc']);
    expect(config.trustProxy).toBe(true);
    expect(config.isProduction).toBe(true);
    expect(config.publicWebUrl).toBe('https://rewatch.cc');
  });

  it('accepts hop counts and address lists for TRUST_PROXY', () => {
    expect(loadConfig({ ...base, TRUST_PROXY: '2' }).trustProxy).toBe(2);
    expect(loadConfig({ ...base, TRUST_PROXY: 'loopback, 10.0.0.0/8' }).trustProxy).toBe(
      'loopback, 10.0.0.0/8',
    );
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'x;y' })).toThrow(ConfigError);
  });

  it('uses secure __Host- session cookies in production', () => {
    const config = loadConfig({
      ...base,
      NODE_ENV: 'production',
      EMAIL_DRIVER: 'smtp',
      SMTP_URL: 'smtp://localhost:25',
      STORAGE_DRIVER: 'local',
      SESSION_COOKIE_SECURE: 'false',
    });
    expect(config.session).toMatchObject({
      cookieName: '__Host-rewatch_session',
      secureCookie: true,
    });
  });

  it('requires a real email transport in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/EMAIL_DRIVER/);
    expect(() => loadConfig({ ...base, EMAIL_DRIVER: 'smtp' })).toThrow(/SMTP_URL/);
  });

  it('reports every invalid variable at once', () => {
    try {
      loadConfig({ DATABASE_URL: 'mysql://nope', PORT: 'abc', WEB_ORIGINS: 'not a url' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const issues = (error as ConfigError).issues.join('\n');
      expect(issues).toContain('DATABASE_URL');
      expect(issues).toContain('PORT');
      expect(issues).toContain('WEB_ORIGINS');
    }
  });

  const production = {
    ...base,
    NODE_ENV: 'production',
    EMAIL_DRIVER: 'smtp',
    SMTP_URL: 'smtps://user:pass@smtp.example.com:465',
  };
  const bucket = {
    S3_ENDPOINT: 'https://files.example.com',
    S3_BUCKET: 'rewatch',
    S3_ACCESS_KEY_ID: 'key',
    S3_SECRET_ACCESS_KEY: 'secret',
  };

  describe('uploads', () => {
    it('use local disk by default in development', () => {
      expect(loadConfig(base).storage).toEqual({ driver: 'local', dir: '.data/uploads' });
    });

    it('use S3 as soon as a bucket is configured, preferring the in-cluster address', () => {
      expect(loadConfig({ ...base, ...bucket }).storage).toEqual({
        driver: 's3',
        endpoint: 'https://files.example.com',
        region: 'auto',
        bucket: 'rewatch',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        forcePathStyle: true,
        prefix: '',
        publicBaseUrl: null,
      });
      const internal = loadConfig({
        ...base,
        ...bucket,
        S3_INTERNAL_ENDPOINT: 'http://storage:9000',
        S3_FORCE_PATH_STYLE: 'false',
        S3_PREFIX: '/preview/pr-4',
      }).storage;
      expect(internal).toMatchObject({
        endpoint: 'http://storage:9000',
        forcePathStyle: false,
        prefix: 'preview/pr-4/',
        publicBaseUrl: null,
      });
    });

    it('keep files under public/ and link to the CDN when one is set', () => {
      expect(
        loadConfig({ ...base, ...bucket, S3_CDN_URL: 'https://cdn.example.com/' }).storage,
      ).toMatchObject({ prefix: 'public/', publicBaseUrl: 'https://cdn.example.com' });
    });

    it('take the CDN folder from S3_CDN_KEY_PREFIX, with or without slashes', () => {
      const cdn = { ...base, ...bucket, S3_CDN_URL: 'https://cdn.example.com' };
      for (const folder of ['images', '/images', 'images/', '/images/']) {
        expect(loadConfig({ ...cdn, S3_CDN_KEY_PREFIX: folder }).storage).toMatchObject({
          prefix: 'images/',
        });
      }
      expect(loadConfig({ ...cdn, S3_CDN_KEY_PREFIX: '' }).storage).toMatchObject({
        prefix: 'public/',
      });
    });

    it('serve an isolated scope through the API: its files are not under the CDN folder', () => {
      expect(
        loadConfig({
          ...base,
          ...bucket,
          S3_PREFIX: 'preview/pr-4',
          S3_CDN_URL: 'https://cdn.example.com',
        }).storage,
      ).toMatchObject({ prefix: 'preview/pr-4/', publicBaseUrl: null });
    });

    it('treat a blank CDN address as none, and refuse one that is not https or has no bucket', () => {
      expect(loadConfig({ ...base, ...bucket, S3_CDN_URL: '  ' }).storage).toMatchObject({
        prefix: '',
        publicBaseUrl: null,
      });
      expect(() =>
        loadConfig({ ...base, ...bucket, S3_CDN_URL: 'http://cdn.example.com' }),
      ).toThrow(/S3_CDN_URL/);
      expect(() => loadConfig({ ...base, S3_CDN_URL: 'https://cdn.example.com' })).toThrow(
        /S3_CDN_URL: Needs S3 storage/,
      );
    });

    it('name every missing S3 variable', () => {
      const { S3_ACCESS_KEY_ID: _id, S3_ENDPOINT: _endpoint, ...partial } = bucket;
      try {
        loadConfig({ ...base, ...partial });
        expect.unreachable();
      } catch (error) {
        const issues = (error as ConfigError).issues.join('\n');
        expect(issues).toContain('S3_ACCESS_KEY_ID');
        expect(issues).toContain('S3_ENDPOINT');
        expect(issues).not.toContain('S3_BUCKET');
      }
    });

    it('must survive a redeploy in production: S3, or an explicit choice of local disk', () => {
      expect(() => loadConfig(production)).toThrow(/survive a redeploy/);
      expect(loadConfig({ ...production, ...bucket }).storage.driver).toBe('s3');
      expect(loadConfig({ ...production, STORAGE_DRIVER: 'local' }).storage.driver).toBe('local');
    });
  });

  describe('running in one container', () => {
    it('defaults the worker, the admin list and the starter catalog to off', () => {
      expect(loadConfig(base)).toMatchObject({
        runWorker: false,
        adminEmails: [],
        catalogBootstrap: false,
        clientIp: { proxySecret: undefined, header: undefined },
      });
    });

    it('reads them', () => {
      const config = loadConfig({
        ...base,
        RUN_WORKER: 'true',
        CATALOG_BOOTSTRAP: '1',
        ADMIN_EMAILS: 'Me@Example.com, other@example.com, me@example.com',
        PROXY_SECRET: 'x'.repeat(32),
        CLIENT_IP_HEADER: 'CF-Connecting-IP',
      });
      expect(config).toMatchObject({
        runWorker: true,
        catalogBootstrap: true,
        adminEmails: ['me@example.com', 'other@example.com'],
        clientIp: { proxySecret: 'x'.repeat(32), header: 'cf-connecting-ip' },
      });
    });

    it('rejects a short proxy secret, a bad header name and a bad admin address', () => {
      expect(() => loadConfig({ ...base, PROXY_SECRET: 'short' })).toThrow(/PROXY_SECRET/);
      expect(() => loadConfig({ ...base, CLIENT_IP_HEADER: 'not a header' })).toThrow(
        /CLIENT_IP_HEADER/,
      );
      expect(() => loadConfig({ ...base, ADMIN_EMAILS: 'me@example.com, nope' })).toThrow(
        /ADMIN_EMAILS/,
      );
    });

    it('reports the version this build was cut as', () => {
      expect(loadConfig(base).version).toMatch(/^\d+\.\d+\.\d+/);
      expect(loadConfig({ ...base, APP_VERSION: '9.9.9' }).version).toBe('9.9.9');
    });
  });

  describe('email settings pasted from a .env file', () => {
    it('lose their quotes (the platform keeps them as part of the value)', () => {
      const config = loadConfig({
        ...base,
        EMAIL_FROM: '"Rewatch <no-reply@rewatch.cc>"',
        EMAIL_DRIVER: 'smtp',
        SMTP_URL: '"smtps://no-reply%40rewatch.cc:secret@smtp.zoho.in:465"',
      });
      expect(config.email.from).toBe('Rewatch <no-reply@rewatch.cc>');
      expect(config.email.smtpUrl).toBe('smtps://no-reply%40rewatch.cc:secret@smtp.zoho.in:465');
    });

    it('must name an address as the sender', () => {
      expect(loadConfig({ ...base, EMAIL_FROM: 'no-reply@rewatch.cc' }).email.from).toBe(
        'no-reply@rewatch.cc',
      );
      for (const bad of ['Rewatch', 'Rewatch <>', 'Rewatch <no-reply>', 'a b c']) {
        expect(() => loadConfig({ ...base, EMAIL_FROM: bad }), bad).toThrow(/EMAIL_FROM/);
      }
    });
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it('enables the offline fixture provider by default', () => {
    expect(loadConfig(base).catalog).toMatchObject({ providers: ['fixture'], musicLinks: false });
  });

  it('takes the Spotify app credentials only as a pair', () => {
    expect(loadConfig(base).catalog.spotify).toBeUndefined();
    expect(
      loadConfig({ ...base, SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' }).catalog
        .spotify,
    ).toEqual({ clientId: 'id', clientSecret: 'secret' });
    expect(() => loadConfig({ ...base, SPOTIFY_CLIENT_ID: 'id' })).toThrow(/SPOTIFY_CLIENT_SECRET/);
    expect(() => loadConfig({ ...base, SPOTIFY_CLIENT_SECRET: 'secret' })).toThrow(
      /SPOTIFY_CLIENT_ID/,
    );
  });

  it('requires credentials for network providers and rejects unknown ones', () => {
    expect(() => loadConfig({ ...base, CATALOG_PROVIDERS: 'tmdb' })).toThrow(/TMDB_API_KEY/);
    expect(() => loadConfig({ ...base, CATALOG_PROVIDERS: 'musicbrainz' })).toThrow(
      /MUSICBRAINZ_USER_AGENT/,
    );
    expect(() =>
      loadConfig({
        ...base,
        CATALOG_PROVIDERS: 'musicbrainz',
        MUSICBRAINZ_USER_AGENT: 'just-a-name',
      }),
    ).toThrow(/MUSICBRAINZ_USER_AGENT/);
    expect(() => loadConfig({ ...base, CATALOG_PROVIDERS: 'imdb' })).toThrow(/CATALOG_PROVIDERS/);

    const config = loadConfig({
      ...base,
      CATALOG_PROVIDERS: 'fixture, tmdb, anilist, musicbrainz, tmdb',
      TMDB_API_KEY: '0123456789abcdef0123',
      MUSICBRAINZ_USER_AGENT: 'Rewatch/0.1 (https://rewatch.example)',
    });
    expect(config.catalog.providers).toEqual(['fixture', 'tmdb', 'anilist', 'musicbrainz']);
  });
});
