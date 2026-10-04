import type { FollowRequestPage, Page, Settings, UserSummary } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { PeopleManager } from '@/components/settings/people-manager';
import { PrivacyForm } from '@/components/settings/privacy-form';
import { SettingsSection } from '@/components/settings/section';
import { apiServer } from '@/lib/api/server';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Privacy settings' };

export default async function PrivacySettingsPage() {
  await requireViewer('/settings/privacy');
  const [settings, requests, blocks, mutes] = await Promise.all([
    apiServer<Settings>('/me/settings'),
    apiServer<FollowRequestPage>('/me/follow-requests?limit=100'),
    apiServer<Page<UserSummary>>('/me/blocks?limit=100'),
    apiServer<Page<UserSummary>>('/me/mutes?limit=100'),
  ]);

  return (
    <>
      <SettingsSection
        title="Privacy"
        description="Who can see each part of your profile. Blocked accounts never see anything."
      >
        <PrivacyForm initial={settings} />
      </SettingsSection>
      <SettingsSection
        id="follow-requests"
        title="Follow requests"
        description="People asking to follow your private account."
      >
        <PeopleManager mode="requests" initial={requests.items.map((request) => request.user)} />
      </SettingsSection>
      <SettingsSection
        title="Blocked"
        description="Blocked accounts can’t see your profile or follow you, and you won’t see theirs."
      >
        <PeopleManager mode="blocks" initial={blocks.items} />
      </SettingsSection>
      <SettingsSection
        title="Muted"
        description="Muted accounts are hidden from your feeds. They aren’t told."
      >
        <PeopleManager mode="mutes" initial={mutes.items} />
      </SettingsSection>
    </>
  );
}
