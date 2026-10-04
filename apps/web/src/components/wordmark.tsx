import Link from 'next/link';

export function Wordmark() {
  return (
    <Link
      href="/"
      className="group inline-flex items-baseline font-display text-[1.65rem] leading-none tracking-tight"
    >
      <span className="italic">rewatch</span>
      <span className="text-accent transition-transform duration-200 group-hover:-translate-y-0.5">
        .
      </span>
      <span className="sr-only">Rewatch home</span>
    </Link>
  );
}
