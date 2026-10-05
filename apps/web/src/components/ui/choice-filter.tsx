import Link from 'next/link';
import type { ReactNode } from 'react';
import { CheckIcon, CloseIcon } from '@/components/ui/icons';
import { FilterMenu } from '@/components/ui/filter-menu';

export interface Choice {
  label: string;
  href: string;
  active: boolean;
}

/**
 * One filter as a pill ("Type: Films") that opens a short list of choices, for the pages whose
 * filters are a single pick out of a few. The first choice is the default: the pill is filled in
 * once something else is chosen. Choices are links, so it works without script and the address
 * carries the filter.
 */
export function ChoiceFilter({
  label,
  choices,
  anyLabel = 'All',
}: {
  label: string;
  /** The default first, then the rest. */
  choices: Choice[];
  /** What the pill says while the default is chosen. */
  anyLabel?: string;
}) {
  const current = choices.find((choice) => choice.active) ?? choices[0];
  const isDefault = !current || current === choices[0];
  return (
    <FilterMenu
      label={label}
      value={isDefault || !current ? anyLabel : current.label}
      active={!isDefault}
    >
      <ul className="min-w-44 space-y-0.5">
        {choices.map((choice) => (
          <li key={choice.label}>
            <Link
              href={choice.href}
              aria-current={choice === current ? 'true' : undefined}
              className="flex items-center justify-between gap-6 rounded-lg px-3 py-2 text-sm hover:bg-surface-2"
            >
              <span className={choice === current ? 'font-medium' : ''}>{choice.label}</span>
              {choice === current ? <CheckIcon className="size-4 text-accent" /> : null}
            </Link>
          </li>
        ))}
      </ul>
    </FilterMenu>
  );
}

/** Filters in one row, with a way back to the unfiltered page once any is set. */
export function FilterRow({
  clearHref,
  children,
}: {
  /** Where "Clear filters" goes; the link only shows when this is given. */
  clearHref?: string;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label="Filters" className="flex flex-wrap items-center gap-2">
      {children}
      {clearHref ? (
        <Link
          href={clearHref}
          className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-muted transition-colors hover:text-fg"
        >
          <CloseIcon className="size-4" />
          Clear filters
        </Link>
      ) : null}
    </div>
  );
}
