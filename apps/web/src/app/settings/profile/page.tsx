import type { Favourites, Profile } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { FavouritesEditor } from '@/components/settings/favourites-editor';
import { ImageUpload } from '@/components/settings/image-upload';
import { ProfileForm } from '@/components/settings/profile-form';
import { SettingsSection } from '@/components/settings/section';
import { apiServer } from '@/lib/api/server';
import { profileHref } from '@/lib/media';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Profile settings' };

export default async function ProfileSettingsPage() {
  const viewer = await requireViewer('/settings/profile');
  const [profile, favourites] = await Promise.all([
    apiServer<Profile>(`/users/${viewer.username}`),
    apiServer<Favourites>(`/users/${viewer.username}/favourites`),
  ]);
  const initials = (profile.displayName ?? profile.username).charAt(0).toUpperCase();

  return (
    <>
      <SettingsSection
        title="Your profile"
        description={
          <>
            How you appear on{' '}
            <Link
              href={profileHref(viewer.username)}
              className="text-fg underline underline-offset-4"
            >
              rewatch.cc/@{viewer.username}
            </Link>
            .
          </>
        }
      >
        <ProfileForm profile={profile} />
      </SettingsSection>
      <SettingsSection title="Avatar" description="Shown next to everything you post.">
        <ImageUpload purpose="avatar" current={profile.avatarUrl} fallback={initials} />
      </SettingsSection>
      <SettingsSection title="Banner" description="A wide image across the top of your profile.">
        <ImageUpload purpose="banner" current={profile.bannerUrl} fallback={initials} />
      </SettingsSection>
      <SettingsSection
        id="favourites"
        title="Favourites"
        description="Up to five per category, in the order you choose. Changes save as you go."
      >
        <FavouritesEditor initial={favourites} />
      </SettingsSection>
    </>
  );
}
