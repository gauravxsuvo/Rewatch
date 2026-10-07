import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

type Redirect = Awaited<ReturnType<NonNullable<NextConfig['redirects']>>>[number];

const isProduction = process.env.NODE_ENV === 'production';
const siteUrl = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000');
const { version } = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
  version: string;
};

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // Only meaningful over HTTPS, and a developer's http://localhost must not remember it.
  ...(isProduction
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
    : []),
];

/**
 * A page opened over plain HTTP goes to the same page on https. The API takes a sign-up or a
 * login only from the https origin, so a page left on HTTP can be read but never used (a link
 * typed without `https://` opens that way in Instagram and WhatsApp). Cloudflare's "Always Use
 * HTTPS" does this before a request reaches us; this is the second line.
 *
 * It is a redirect rule, not code in `proxy.ts`, so the router answers it without running
 * anything on the pages that matter. Only the edge's own `CF-Visitor` header is read: an
 * `X-Forwarded-Proto` that a hop in front of us rewrote could turn this into a loop. The
 * address is the configured site, never the Host header the visitor sent.
 */
export function httpsRedirects(site: URL): Redirect[] {
  if (site.protocol !== 'https:') return [];
  return [
    {
      source: '/:path*',
      has: [{ type: 'header', key: 'cf-visitor', value: HTTP_VISITOR }],
      destination: `${site.origin}/:path*`,
      permanent: true,
    },
  ];
}

/** `CF-Visitor: {"scheme":"http"}`: the visitor reached the edge over plain HTTP. */
export const HTTP_VISITOR = '.*"scheme":"http".*';

/** One canonical host: the www form of the site's address goes to the plain one. */
export function canonicalHostRedirects(site: URL): Redirect[] {
  if (site.hostname.startsWith('www.')) return [];
  return [
    {
      source: '/:path*',
      has: [{ type: 'host', value: `www.${site.hostname}` }],
      destination: `${site.origin}/:path*`,
      permanent: true,
    },
  ];
}

/**
 * How many workers `next build` uses to collect page data. Left alone it is one per CPU less one,
 * and every worker loads every route, so on a many-core build host that is shared with other builds
 * and running containers (15 workers on Portways) the peak memory crashed one with SIGSEGV on the
 * first deploy of 1.4.0, while the same image built cleanly elsewhere. Four is plenty for this site.
 */
export const BUILD_WORKERS = 4;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // A self-contained server (`server.js` plus only the files it needs) for the container image.
  output: 'standalone',
  // The workspace packages live outside this app's folder; trace them too.
  outputFileTracingRoot: path.join(process.cwd(), '../../'),
  // The share cards and link previews read their fonts from disk, which the tracer cannot see on its own.
  outputFileTracingIncludes: {
    '/share/**': ['./assets/fonts/*.woff'],
    '/og/**': ['./assets/fonts/*.woff'],
  },
  experimental: { cpus: BUILD_WORKERS },
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@rewatch/contracts'],
  // Shown in the footer; the version this build was cut as.
  env: { NEXT_PUBLIC_APP_VERSION: version },
  // Development only: the route badge would sit on top of the side navigation's More button.
  devIndicators: { position: 'bottom-right' },
  images: {
    // A cover is fetched from its source once per size and kept for a week, not four hours: album
    // covers come through slow redirects (see `artworkRetries`), and a picture hardly ever changes.
    minimumCacheTTL: 7 * 24 * 60 * 60,
    // Artwork from catalog providers (TMDB, AniList, Cover Art Archive → archive.org).
    remotePatterns: [
      { protocol: 'https', hostname: 'image.tmdb.org', pathname: '/t/p/**' },
      { protocol: 'https', hostname: 's4.anilist.co' },
      { protocol: 'https', hostname: 'coverartarchive.org' },
      { protocol: 'https', hostname: '**.archive.org' },
    ],
  },
  async rewrites() {
    // Browser → same-origin /api/v1/* → API is `src/proxy.ts` (the API's address is a
    // runtime setting; a rewrite's destination would be fixed at build time).
    return [
      // Public profile URLs: /@ada → /u/ada (also /@ada/followers, /@ada/diary …).
      { source: '/@:username', destination: '/u/:username' },
      {
        source:
          '/@:username/:section(followers|following|diary|ratings|backlog|reviews|lists|activity|stats|taste|match|socials)',
        destination: '/u/:username/:section',
      },
      { source: '/@:username/review/:id', destination: '/u/:username/review/:id' },
      { source: '/@:username/lists/:slug', destination: '/u/:username/lists/:slug' },
    ];
  },
  async redirects() {
    if (!isProduction) return [];
    return [...httpsRedirects(siteUrl), ...canonicalHostRedirects(siteUrl)];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
