import type { Session } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { ChangePasswordForm } from '@/components/settings/change-password-form';
import { SettingsSection } from '@/components/settings/section';
import { SessionsList } from '@/components/settings/sessions-list';
import { apiServer } from '@/lib/api/server';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Security settings' };

export default async function SecuritySettingsPage() {
  await requireViewer('/settings/security');
  const { items } = await apiServer<{ items: Session[] }>('/auth/sessions');

  return (
    <>
      <SettingsSection
        title="Password"
        description="Changing your password signs you out on every other device."
      >
        <ChangePasswordForm />
      </SettingsSection>

      <SettingsSection
        title="Where you’re signed in"
        description="Sign out of anything you don’t recognise, then change your password."
      >
        <SessionsList initial={items} />
      </SettingsSection>
    </>
  );
}
