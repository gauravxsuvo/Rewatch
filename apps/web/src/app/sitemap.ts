import type { MetadataRoute } from 'next';
import { LEGAL_PAGES, PUBLIC_PAGES, SITE_URL } from '@/lib/site';

/**
 * The fixed, public pages. Individual works and people are found by following links from
 * these (a sitemap of the whole catalog comes with the sharing work, Phase 17).
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...PUBLIC_PAGES.map((path) => ({
      url: `${SITE_URL}${path === '/' ? '' : path}`,
      changeFrequency: 'daily' as const,
      priority: path === '/' ? 1 : 0.7,
    })),
    ...LEGAL_PAGES.map((page) => ({
      url: `${SITE_URL}${page.href}`,
      changeFrequency: 'yearly' as const,
      priority: 0.3,
    })),
  ];
}
