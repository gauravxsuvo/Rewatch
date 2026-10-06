import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** One numbered part of the brand page: a rule, the number, the title, a lead, then its content. */
export function BrandSection({
  id,
  number,
  title,
  lede,
  children,
}: {
  id: string;
  number: string;
  title: string;
  lede: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-16 border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col gap-14 px-5 py-16 sm:gap-20 sm:px-8 sm:py-24">
        <header className="flex flex-col gap-5">
          <span aria-hidden className="font-display text-5xl italic leading-none text-subtle">
            {number}
          </span>
          <h2
            id={`${id}-h`}
            className="max-w-[18ch] text-balance font-display text-4xl sm:text-5xl"
          >
            {title}
          </h2>
          <p className="max-w-2xl text-lg leading-relaxed text-muted">{lede}</p>
        </header>
        {children}
      </div>
    </section>
  );
}

/** A part of a section: a small title, a line or two, then what it is about. */
export function Sub({
  title,
  intro,
  children,
  className,
}: {
  title: string;
  intro?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-7', className)}>
      <div className="flex max-w-2xl flex-col gap-2">
        <h3 className="font-display text-2xl">{title}</h3>
        {intro ? <p className="text-muted">{intro}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** A quiet bordered box, as the app draws a card. */
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('rounded-2xl ring-1 ring-inset ring-line', className)}>{children}</div>;
}

/** A table that scrolls sideways on a narrow screen and keeps its hairlines. */
export function DataTable({ head, children }: { head: readonly string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-2xl ring-1 ring-inset ring-line">
      <table className="w-full min-w-[34rem] border-collapse text-left text-[15px]">
        <thead>
          <tr>
            {head.map((label) => (
              <th key={label} className="px-4 py-3.5 text-sm font-medium text-muted">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_td]:border-t [&_td]:border-line [&_td]:px-4 [&_td]:py-3.5 [&_td]:align-top">
          {children}
        </tbody>
      </table>
    </div>
  );
}
