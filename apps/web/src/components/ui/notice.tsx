import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'neutral' | 'danger' | 'success';

const tones: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-fg ring-line',
  danger: 'bg-danger/10 text-danger ring-danger/30',
  success: 'bg-success/10 text-success ring-success/30',
};

/** Inline message block. Errors are announced to screen readers. */
export function Notice({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('rounded-lg px-4 py-3 text-sm ring-1 ring-inset', tones[tone], className)}
    >
      {children}
    </div>
  );
}
