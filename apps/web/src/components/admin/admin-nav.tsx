'use client';

import type { UserRole } from '@rewatch/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/cn';

const TABS = [
  { href: '/admin', label: 'Overview', match: (path: string) => path === '/admin', admin: false },
  {
    href: '/admin/reports',
    label: 'Reports',
    match: (path: string) => path.startsWith('/admin/reports') || path.startsWith('/admin/cases'),
    admin: false,
  },
  {
    href: '/admin/content',
    label: 'Moderated content',
    match: (path: string) => path.startsWith('/admin/content'),
    admin: false,
  },
  {
    href: '/admin/users',
    label: 'People',
    match: (path: string) => path.startsWith('/admin/users'),
    admin: false,
  },
  {
    href: '/admin/catalog',
    label: 'Catalog',
    match: (path: string) => path.startsWith('/admin/catalog'),
    admin: false,
  },
  {
    href: '/admin/log',
    label: 'Decisions',
    match: (path: string) => path.startsWith('/admin/log'),
    admin: false,
  },
  {
    href: '/admin/audit',
    label: 'Audit trail',
    match: (path: string) => path.startsWith('/admin/audit'),
    admin: true,
  },
] as const;

/** The moderators' tabs; the audit trail is for admins only. */
export function AdminNav({ role }: { role: UserRole }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Moderation"
      className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-line"
    >
      {TABS.filter((tab) => !tab.admin || role === 'admin').map((tab) => {
        const active = tab.match(pathname);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 pb-3 text-sm font-medium transition-colors',
              active ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
