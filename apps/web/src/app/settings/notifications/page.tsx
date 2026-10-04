import type { NotificationPreferences } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { NotificationPreferencesForm } from '@/components/settings/notification-preferences-form';
import { SettingsSection } from '@/components/settings/section';
import { apiServer } from '@/lib/api/server';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Notification settings' };

export default async function NotificationSettingsPage() {
  await requireViewer('/settings/notifications');
  const preferences = await apiServer<NotificationPreferences>('/me/notification-preferences');
  return (
    <SettingsSection
      title="Notifications"
      description="Choose what shows up in your notification centre. People you block or mute never appear."
    >
      <NotificationPreferencesForm initial={preferences} />
    </SettingsSection>
  );
}
