import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AdminNav } from '@/components/admin/admin-nav';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = {
  title: 'Moderation',
  robots: { index: false, follow: false },
};

/**
 * The moderators' tools. Signed-out visitors are sent to log in; anyone who is
 * not a moderator finds nothing here (a 404, so the section does not announce
 * itself). The API checks the role on every call regardless.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const viewer = await requireViewer('/admin');
  if (viewer.role === 'user') notFound();
  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <h1 className="font-display text-4xl sm:text-5xl">Moderation</h1>
      <AdminNav role={viewer.role} />
      <div className="mt-8">{children}</div>
    </div>
  );
}
