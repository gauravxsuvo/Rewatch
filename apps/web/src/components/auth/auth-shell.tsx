import type { ReactNode } from 'react';

/** Shared frame for sign-in/up and account-recovery pages. */
export function AuthShell({
  eyebrow,
  title,
  description,
  children,
  footer,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="mx-auto w-full max-w-md px-5 pb-24 pt-14 sm:pt-24">
      {eyebrow ? <p className="text-sm font-medium tracking-wide text-muted">{eyebrow}</p> : null}
      <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">{title}</h1>
      {description ? <p className="mt-4 leading-relaxed text-muted">{description}</p> : null}
      <div className="mt-10">{children}</div>
      {footer ? (
        <div className="mt-10 border-t border-line pt-6 text-sm text-muted">{footer}</div>
      ) : null}
    </section>
  );
}
