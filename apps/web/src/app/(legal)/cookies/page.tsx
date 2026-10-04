import type { Metadata } from 'next';
import Link from 'next/link';
import { Clause, LegalPage } from '@/components/legal/legal-page';

export const metadata: Metadata = {
  title: 'Cookies',
  description: 'The one cookie Rewatch sets, and the one thing it remembers in your browser.',
};

export default function CookiesPage() {
  return (
    <LegalPage
      title="Cookies"
      intro="Rewatch sets one cookie, and only when you sign in. There are no advertising, tracking or analytics cookies, so there is no banner to click away."
    >
      <Clause title="The sign-in cookie">
        <p>
          When you log in, Rewatch sets <code className="text-fg">__Host-rewatch_session</code>. It
          holds a random token that identifies your session, nothing about you. It is HttpOnly
          (scripts cannot read it), Secure and bound to this site only. It lasts as long as the
          session: up to 30 days without use and 180 days in all, and it is removed when you sign
          out. Without it you could not stay signed in, so it needs no consent.
        </p>
      </Clause>

      <Clause title="Your light or dark choice">
        <p>
          If you choose a theme with the sun and moon button, your browser remembers it in its local
          storage under <code className="text-fg">rewatch-theme</code>. It never leaves your device.
        </p>
      </Clause>

      <Clause title="From our network provider">
        <p>
          Cloudflare, which protects and delivers the site, may set strictly necessary security
          cookies to tell people from automated abuse. They are not used for advertising.
        </p>
      </Clause>

      <p className="text-muted">
        More about what we keep and why is in the{' '}
        <Link href="/privacy" className="underline underline-offset-4 hover:text-fg">
          Privacy Policy
        </Link>
        .
      </p>
    </LegalPage>
  );
}
