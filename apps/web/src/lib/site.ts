/** Facts about this installation that more than one page states. */

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);

/** Where people write to us: legal questions, takedown requests, reports of abuse. */
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? 'support@rewatch.cc';

/** The version this build was cut as (see `next.config.ts`). */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.0.0';

/** The releases page, where each version's changes are written up. */
export const RELEASES_URL = 'https://github.com/gauravxsuvo/Rewatch/releases';

/**
 * Pages that anyone may read and a search engine may list. Everything else (settings,
 * notifications, moderation, the API) is for signed-in people or for machines.
 */
export const PUBLIC_PAGES = ['/', '/explore', '/browse', '/search'] as const;

export const LEGAL_PAGES = [
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/cookies', label: 'Cookies' },
  { href: '/guidelines', label: 'Guidelines' },
  { href: '/contact', label: 'Contact' },
] as const;

/** When the legal pages were last changed in substance (`TERMS_VERSION` in the contracts). */
export const LEGAL_UPDATED = 'October 4, 2026';
