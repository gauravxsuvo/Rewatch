import type { Metadata, Viewport } from 'next';
import { Inter, Newsreader } from 'next/font/google';
import type { ReactNode } from 'react';
import { NotificationsProvider } from '@/components/notifications/notifications-panel';
import { AppNav } from '@/components/shell/app-nav';
import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';
import { navItems } from '@/lib/navigation';
import { OG_IMAGE, SITE_PREVIEW } from '@/lib/og-meta';
import { getViewer } from '@/lib/session';
import { themeInitScript } from '@/lib/theme';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const newsreader = Newsreader({
  subsets: ['latin'],
  variable: '--font-newsreader',
  style: ['normal', 'italic'],
  display: 'swap',
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: 'Rewatch: where you keep your taste', template: '%s · Rewatch' },
  description:
    'Track, rate and review the films, series, anime and music you love. Build your taste, and find the people who share it.',
  applicationName: 'Rewatch',
  // Every page without a picture of its own shows the site's.
  openGraph: {
    type: 'website',
    siteName: 'Rewatch',
    images: [{ url: SITE_PREVIEW, ...OG_IMAGE, alt: 'Rewatch: where you keep your taste' }],
  },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#0c0c0e' },
    { media: '(prefers-color-scheme: light)', color: '#f8f7f4' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The shell must render even if the API is briefly unreachable: show signed-out chrome.
  const viewer = await getViewer().catch(() => null);
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${inter.variable} ${newsreader.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="sr-only z-[60] rounded-full bg-accent px-4 py-2 text-accent-fg focus:not-sr-only focus:fixed focus:left-4 focus:top-3"
        >
          Skip to content
        </a>
        <NotificationsProvider
          viewer={viewer ? { id: viewer.id, username: viewer.username } : null}
        >
          <AppNav items={navItems(viewer)} signedIn={viewer !== null} />
          {/* Room for the side navigation: a rail on the left from md, a bar along the bottom below it. */}
          <div className="flex min-h-dvh flex-col pb-14 md:pb-0 md:pl-[72px] xl:pl-60">
            <SiteHeader viewer={viewer} />
            <main id="main" className="flex-1">
              {children}
            </main>
            <SiteFooter />
          </div>
        </NotificationsProvider>
      </body>
    </html>
  );
}
