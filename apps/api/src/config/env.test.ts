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

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it('enables the offline fixture provider by default', () => {
    expect(loadConfig(base).catalog).toEqual({ providers: ['fixture'] });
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
