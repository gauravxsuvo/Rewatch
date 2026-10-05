import Link from 'next/link';
import { BrandMark } from './brand-mark';

/** The mark with the name beside it; `compact` is the mark alone, for the slim side navigation. */
export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/"
      className="group inline-flex items-center gap-2.5 font-display text-[1.65rem] leading-none tracking-tight"
    >
      <BrandMark className="size-8 transition-transform duration-200 group-hover:-rotate-3" />
      {compact ? null : (
        <span className="inline-flex items-baseline">
          <span className="italic">rewatch</span>
          <span className="text-accent">.</span>
        </span>
      )}
      <span className="sr-only">Rewatch home</span>
    </Link>
  );
}
