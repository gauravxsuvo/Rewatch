import Link from 'next/link';
import { APP_VERSION, LEGAL_PAGES } from '@/lib/site';

export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-10 text-sm text-subtle sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <p>
          <span className="font-display italic text-muted">rewatch.</span> Where you keep your
          taste.
        </p>
        <p>Films · Series · Anime · Music</p>
      </div>
      <nav
        aria-label="About Rewatch"
        className="mx-auto flex max-w-6xl flex-wrap gap-x-5 gap-y-2 px-5 pb-10 text-sm text-muted sm:px-8"
      >
        {LEGAL_PAGES.map((page) => (
          <Link key={page.href} href={page.href} className="hover:text-fg hover:underline">
            {page.label}
          </Link>
        ))}
        <span className="text-subtle">v{APP_VERSION}</span>
      </nav>
    </footer>
  );
}
