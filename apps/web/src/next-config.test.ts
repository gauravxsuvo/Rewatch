import { describe, expect, it } from 'vitest';
import nextConfig, {
  BUILD_WORKERS,
  canonicalHostRedirects,
  HTTP_VISITOR,
  httpsRedirects,
} from '../next.config';

/** Next matches a header condition's value as a pattern over the whole header. */
const matches = (header: string) => new RegExp(`^(?:${HTTP_VISITOR})$`).test(header);

describe('sending plain HTTP to https', () => {
  it('goes to the same page on the site, keeping the path', () => {
    const [rule] = httpsRedirects(new URL('https://rewatch.cc'));
    expect(rule).toMatchObject({
      source: '/:path*',
      destination: 'https://rewatch.cc/:path*',
      permanent: true,
      has: [{ type: 'header', key: 'cf-visitor' }],
    });
  });

  it('only fires for a visitor the edge says came over http', () => {
    expect(matches('{"scheme":"http"}')).toBe(true);
    expect(matches('{"scheme":"https"}')).toBe(false);
    expect(matches('')).toBe(false);
  });

  it('has nowhere to send anyone when the site itself is not on https', () => {
    expect(httpsRedirects(new URL('http://localhost:3000'))).toEqual([]);
  });
});

describe('one canonical host', () => {
  it('sends the www form to the plain address', () => {
    expect(canonicalHostRedirects(new URL('https://rewatch.cc'))).toEqual([
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www.rewatch.cc' }],
        destination: 'https://rewatch.cc/:path*',
        permanent: true,
      },
    ]);
  });

  it('leaves a site that is itself on www alone', () => {
    expect(canonicalHostRedirects(new URL('https://www.rewatch.cc'))).toEqual([]);
  });
});

describe('building on a shared host', () => {
  it('collects page data with a few workers, not one per CPU', () => {
    // Left at Next's default a 16-core build host ran 15 workers and one crashed (SIGSEGV).
    expect(BUILD_WORKERS).toBeGreaterThanOrEqual(2);
    expect(BUILD_WORKERS).toBeLessThanOrEqual(4);
    expect(nextConfig.experimental?.cpus).toBe(BUILD_WORKERS);
  });
});
