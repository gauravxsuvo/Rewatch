import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/**
 * Public pages may be listed. Accounts' own pages, the API and moderation are for people
 * who are signed in or for machines, and have nothing worth indexing. (What a person has
 * made private is not served to crawlers at all: the server decides, not this file.)
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/api/',
          '/share/',
          '/admin',
          '/settings',
          '/notifications',
          '/login',
          '/signup',
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
