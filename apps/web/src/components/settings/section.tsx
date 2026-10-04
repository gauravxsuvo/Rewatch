import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function SettingsSection({
  title,
  description,
  children,
  tone = 'default',
  id,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  tone?: 'default' | 'danger';
  id?: string;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="grid gap-6 border-t border-line py-10 first:border-t-0 first:pt-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] md:gap-10"
    >
      <div>
        <h2
          id={headingId}
          className={cn('font-display text-2xl', tone === 'danger' && 'text-danger')}
        >
          {title}
        </h2>
        {description ? (
          <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>
        ) : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
