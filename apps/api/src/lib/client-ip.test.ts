import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { clientIpOf, CLIENT_IP_HEADER_FROM_WEB, PROXY_SECRET_HEADER } from './client-ip';

const SECRET = 's'.repeat(40);

function request(headers: Record<string, string | string[]>, ip = '10.0.0.9'): FastifyRequest {
  return { headers, ip } as unknown as FastifyRequest;
}

describe('clientIpOf', () => {
  it('falls back to the connection address when nothing is configured', () => {
    expect(clientIpOf(request({ 'cf-connecting-ip': '203.0.113.5' }), {})).toBe('10.0.0.9');
  });

  it('believes the web server about the browser, but only with the shared secret', () => {
    const config = { proxySecret: SECRET };
    const sent = {
      [PROXY_SECRET_HEADER]: SECRET,
      [CLIENT_IP_HEADER_FROM_WEB]: '198.51.100.20',
    };
    expect(clientIpOf(request(sent), config)).toBe('198.51.100.20');
    expect(clientIpOf(request({ ...sent, [PROXY_SECRET_HEADER]: 'x'.repeat(40) }), config)).toBe(
      '10.0.0.9',
    );
    expect(clientIpOf(request({ ...sent, [PROXY_SECRET_HEADER]: 'short' }), config)).toBe(
      '10.0.0.9',
    );
    expect(clientIpOf(request({ [CLIENT_IP_HEADER_FROM_WEB]: '198.51.100.20' }), config)).toBe(
      '10.0.0.9',
    );
  });

  it('ignores the web server header when no secret is configured', () => {
    expect(
      clientIpOf(
        request({ [PROXY_SECRET_HEADER]: SECRET, [CLIENT_IP_HEADER_FROM_WEB]: '198.51.100.20' }),
        {},
      ),
    ).toBe('10.0.0.9');
  });

  it('uses the edge header for direct callers, and the secret takes precedence over it', () => {
    const config = { proxySecret: SECRET, header: 'cf-connecting-ip' };
    expect(clientIpOf(request({ 'cf-connecting-ip': '203.0.113.5' }), config)).toBe('203.0.113.5');
    expect(
      clientIpOf(
        request({
          'cf-connecting-ip': '203.0.113.5',
          [PROXY_SECRET_HEADER]: SECRET,
          [CLIENT_IP_HEADER_FROM_WEB]: '198.51.100.20',
        }),
        config,
      ),
    ).toBe('198.51.100.20');
  });

  it('accepts IPv6 and refuses anything that is not an address', () => {
    const config = { header: 'cf-connecting-ip' };
    expect(clientIpOf(request({ 'cf-connecting-ip': '2001:db8::1' }), config)).toBe('2001:db8::1');
    for (const bad of ['', 'unknown', '1.2.3.4, 5.6.7.8', '999.1.1.1', '<script>']) {
      expect(clientIpOf(request({ 'cf-connecting-ip': bad }), config)).toBe('10.0.0.9');
    }
  });

  it('refuses a forged address even with a valid secret', () => {
    const config = { proxySecret: SECRET, header: 'cf-connecting-ip' };
    expect(
      clientIpOf(
        request({
          [PROXY_SECRET_HEADER]: SECRET,
          [CLIENT_IP_HEADER_FROM_WEB]: 'not-an-ip',
          'cf-connecting-ip': '203.0.113.5',
        }),
        config,
      ),
    ).toBe('203.0.113.5');
  });
});
