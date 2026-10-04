import Link from 'next/link';
import { APP_VERSION, LEGAL_PAGES, RELEASES_URL } from '@/lib/site';

export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-10 text-sm text-subtle sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <p>
          <span className="font-display italic text-muted">rewatch.</span> — where you keep your
          taste.
        </p>
        <p>Films · Series · Anime · Music</p>
      </div>
      <nav
        aria-label="About Rewatch"
        className="mx-auto flex max-w-6xl flex-wrap gap-x-5 gap-y-2 px-5 pb-6 text-sm text-muted sm:px-8"
      >
        {LEGAL_PAGES.map((page) => (
          <Link key={page.href} href={page.href} className="hover:text-fg hover:underline">
            {page.label}
          </Link>
        ))}
        <a
          href={RELEASES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-subtle hover:text-fg hover:underline"
        >
          v{APP_VERSION}
        </a>
      </nav>
      <p className="mx-auto max-w-6xl px-5 pb-10 text-xs leading-relaxed text-subtle sm:px-8">
        Film and series data and images come from TMDB. This product uses the TMDB API but is not
        endorsed or certified by TMDB. Anime data comes from AniList; music data from MusicBrainz,
        with cover art from the Cover Art Archive.
      </p>
    </footer>
  );
}
