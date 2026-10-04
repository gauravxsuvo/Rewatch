import Link from 'next/link';
import { cn } from '@/lib/cn';

export interface Chip {
  label: string;
  href: string;
  active: boolean;
}

/**
 * Link-based filters (server-rendered, no JavaScript needed). `scrollable`
 * keeps a long row on one line that scrolls sideways on a phone, instead of
 * wrapping into a tall block.
 */
export function FilterChips({
  label,
  chips,
  scrollable = false,
}: {
  label: string;
  chips: Chip[];
  scrollable?: boolean;
}) {
  return (
    <nav
      aria-label={label}
      className={cn(
        'flex flex-wrap items-center gap-2',
        scrollable && 'max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:pb-1',
      )}
    >
      {chips.map((chip) => (
        <Link
          key={chip.label}
          href={chip.href}
          aria-current={chip.active ? 'true' : undefined}
          className={cn(
            'inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors',
            chip.active
              ? 'bg-fg text-bg'
              : 'text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong',
          )}
        >
          {chip.label}
        </Link>
      ))}
    </nav>
  );
}

/** `/path?a=1&b=2` from defined, non-empty values only. */
export function hrefWith(
  base: string,
  params: Record<string, string | number | null | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.size > 0 ? `${base}?${query}` : base;
}
