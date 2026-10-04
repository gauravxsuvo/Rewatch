import type { ReactNode } from 'react';
import { SettingsNav } from '@/components/settings/settings-nav';
import { requireViewer } from '@/lib/session';

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  await requireViewer('/settings');
  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <h1 className="font-display text-4xl sm:text-5xl">Settings</h1>
      <SettingsNav />
      <div className="mt-10">{children}</div>
    </div>
  );
}
