import Link from 'next/link';
import type { ReactNode } from 'react';
import { CONTACT_EMAIL, LEGAL_PAGES, LEGAL_UPDATED } from '@/lib/site';

/** Frame for the Terms, Privacy Policy and the other pages that state the rules. */
export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="mx-auto w-full max-w-3xl px-5 pb-24 pt-14 sm:px-8 sm:pt-20">
      <p className="text-sm font-medium tracking-wide text-muted">
        Rewatch · Updated {LEGAL_UPDATED}
      </p>
      <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">{title}</h1>
      <p className="mt-5 text-lg leading-relaxed text-muted">{intro}</p>
      <div className="legal mt-10 space-y-10">{children}</div>
      <nav
        aria-label="Legal pages"
        className="mt-16 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-6 text-sm text-muted"
      >
        {LEGAL_PAGES.map((page) => (
          <Link key={page.href} href={page.href} className="hover:text-fg hover:underline">
            {page.label}
          </Link>
        ))}
        <span className="text-subtle">
          Questions?{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} className="hover:text-fg hover:underline">
            {CONTACT_EMAIL}
          </a>
        </span>
      </nav>
    </article>
  );
}

/** One numbered-feeling section of a legal page. */
export function Clause({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 leading-relaxed text-muted">
      <h2 className="font-display text-2xl text-fg">{title}</h2>
      {children}
    </section>
  );
}

export function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-1.5 pl-5">{children}</ul>;
}
