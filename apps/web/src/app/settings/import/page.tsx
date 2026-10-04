import type { ImportState } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { LetterboxdImport } from '@/components/settings/letterboxd-import';
import { SettingsSection } from '@/components/settings/section';
import { apiServer } from '@/lib/api/server';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Import settings' };

export default async function ImportSettingsPage() {
  const viewer = await requireViewer('/settings/import');
  const state = await apiServer<ImportState>('/me/imports/latest');

  return (
    <SettingsSection
      title="Import from Letterboxd"
      description="Bring your ratings, diary, reviews, likes and watchlist over. Films that Rewatch does not have yet are added for you."
    >
      <LetterboxdImport initial={state} username={viewer.username} />
    </SettingsSection>
  );
}
