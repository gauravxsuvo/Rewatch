import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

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
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@rewatch/contracts'],
  // Shown in the footer; the version this build was cut as.
  env: { NEXT_PUBLIC_APP_VERSION: version },
  // Development only: the route badge would sit on top of the side navigation's More button.
  devIndicators: { position: 'bottom-right' },
  images: {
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
    // One canonical host: the www form of the site's address goes to the plain one.
    if (!isProduction || siteUrl.hostname.startsWith('www.')) return [];
    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: `www.${siteUrl.hostname}` }],
        destination: `${siteUrl.origin}/:path*`,
        permanent: true,
      },
    ];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
