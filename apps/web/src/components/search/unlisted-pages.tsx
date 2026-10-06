import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';
import { NextArrow } from '@/components/ui/icons';
import type { UnlistedPage } from '@/lib/search';

/**
 * Pages of Rewatch that nothing links to and that a search leads to ("brand", "logo"): shown
 * above the results, only when the words typed ask for them.
 */
export function UnlistedPageCards({ pages }: { pages: readonly UnlistedPage[] }) {
  return (
    <section aria-labelledby="h-site" className="mb-12">
      <h2 id="h-site" className="mb-5 font-display text-2xl">
        On Rewatch
      </h2>
      <ul className="flex flex-col gap-3">
        {pages.map((page) => (
          <li key={page.href}>
            <Link
              href={page.href}
              className="group flex items-center gap-4 rounded-2xl px-5 py-4 ring-1 ring-inset ring-line transition-colors hover:ring-line-strong"
            >
              <BrandMark className="size-9 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium group-hover:text-accent">
                  {page.title}
                </span>
                <span className="block text-sm text-subtle">{page.detail}</span>
              </span>
              <NextArrow className="text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
