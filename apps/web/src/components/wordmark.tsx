import Link from 'next/link';

/** `compact` is the "r." monogram, for the slim side navigation. */
export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/"
      className="group inline-flex items-baseline font-display text-[1.65rem] leading-none tracking-tight"
    >
      <span className="italic">{compact ? 'r' : 'rewatch'}</span>
      <span className="text-accent transition-transform duration-200 group-hover:-translate-y-0.5">
        .
      </span>
      <span className="sr-only">Rewatch home</span>
    </Link>
  );
}
