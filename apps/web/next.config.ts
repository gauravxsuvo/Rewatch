import type { NextConfig } from 'next';

const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@rewatch/contracts'],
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
    return [
      // Browser → same-origin /api/v1/* → API. Keeps session cookies first-party.
      { source: '/api/v1/:path*', destination: `${apiInternalUrl}/v1/:path*` },
      // Public profile URLs: /@ada → /u/ada (also /@ada/followers, /@ada/diary …).
      { source: '/@:username', destination: '/u/:username' },
      {
        source:
          '/@:username/:section(followers|following|diary|ratings|backlog|reviews|lists|activity|stats)',
        destination: '/u/:username/:section',
      },
      { source: '/@:username/review/:id', destination: '/u/:username/review/:id' },
      { source: '/@:username/lists/:slug', destination: '/u/:username/lists/:slug' },
    ];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
