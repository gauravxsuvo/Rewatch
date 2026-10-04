import { describe, expect, it } from 'vitest';
import { ApiAddressError, addressHeaders, apiBaseUrl, visitorAddress } from './edge';

const headers = (init: Record<string, string>) => new Headers(init);

describe('visitorAddress', () => {
  it('uses only the header the platform edge fills in, when one is configured', () => {
    const env = { CLIENT_IP_HEADER: 'CF-Connecting-IP' };
    const incoming = headers({
      'cf-connecting-ip': '203.0.113.9',
      // A visitor can write anything here; it is not the edge's word.
      'x-forwarded-for': '1.2.3.4, 5.6.7.8',
    });
    expect(visitorAddress(incoming, env)).toBe('203.0.113.9');
    expect(visitorAddress(headers({ 'x-forwarded-for': '1.2.3.4' }), env)).toBeUndefined();
  });

  it('falls back to the first hop of X-Forwarded-For in development', () => {
    expect(visitorAddress(headers({ 'x-forwarded-for': '198.51.100.4, 10.0.0.1' }), {})).toBe(
      '198.51.100.4',
    );
    expect(visitorAddress(headers({}), {})).toBeUndefined();
  });

  it('accepts IPv6 and refuses anything that is not an address', () => {
    const env = { CLIENT_IP_HEADER: 'cf-connecting-ip' };
    expect(visitorAddress(headers({ 'cf-connecting-ip': '2001:db8::7' }), env)).toBe('2001:db8::7');
    for (const bad of ['unknown', '', '999.1.1.1', '1.2.3.4:80', '<script>']) {
      expect(visitorAddress(headers({ 'cf-connecting-ip': bad }), env)).toBeUndefined();
    }
  });
});

describe('addressHeaders', () => {
  const env = { CLIENT_IP_HEADER: 'cf-connecting-ip', PROXY_SECRET: 's'.repeat(40) };

  it('signs the visitor address for the API', () => {
    expect(addressHeaders(headers({ 'cf-connecting-ip': '203.0.113.9' }), env)).toEqual({
      'x-forwarded-for': '203.0.113.9',
      'x-rewatch-client-ip': '203.0.113.9',
      'x-rewatch-proxy-secret': 's'.repeat(40),
    });
  });

  it('sends no secret in development (none configured), only the forwarded address', () => {
    expect(addressHeaders(headers({ 'x-forwarded-for': '198.51.100.4' }), {})).toEqual({
      'x-forwarded-for': '198.51.100.4',
    });
  });

  it('says nothing when the visitor is unknown, and never repeats what a visitor claimed', () => {
    expect(addressHeaders(headers({}), env)).toEqual({});
    const claimed = headers({
      'x-rewatch-client-ip': '6.6.6.6',
      'x-rewatch-proxy-secret': 'guess',
    });
    expect(addressHeaders(claimed, env)).toEqual({});
  });
});

describe('apiBaseUrl', () => {
  it('reads the environment when asked, so one build runs against any API', () => {
    expect(apiBaseUrl({})).toBe('http://localhost:4000');
    expect(apiBaseUrl({ API_INTERNAL_URL: 'https://api.rewatch.cc/' })).toBe(
      'https://api.rewatch.cc',
    );
  });
});

describe('apiBaseUrl when the setting is not an address', () => {
  it('refuses it, with a message that does not repeat the value', () => {
    for (const bad of ['PvkNrzfBnCPsS5e', 'api.rewatch.cc', 'ftp://api.rewatch.cc', '', '   ']) {
      expect(() => apiBaseUrl({ API_INTERNAL_URL: bad }), JSON.stringify(bad)).toThrow(
        ApiAddressError,
      );
    }
    try {
      apiBaseUrl({ API_INTERNAL_URL: 'PvkNrzfBnCPsS5e' });
    } catch (error) {
      expect((error as Error).message).not.toContain('PvkNrzfBnCPsS5e');
      expect((error as Error).message).toContain('https://api.rewatch.cc');
    }
  });

  it('accepts http and https addresses, with or without a trailing slash', () => {
    expect(apiBaseUrl({ API_INTERNAL_URL: 'https://api.rewatch.cc/' })).toBe(
      'https://api.rewatch.cc',
    );
    expect(apiBaseUrl({ API_INTERNAL_URL: ' http://api:4000 ' })).toBe('http://api:4000');
  });
});
