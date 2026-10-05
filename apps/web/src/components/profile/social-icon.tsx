import type { SocialPlatform } from '@rewatch/contracts';
import type { ComponentType } from 'react';
import {
  CloseIcon,
  SocialAtIcon,
  SocialCameraIcon,
  SocialCloudIcon,
  SocialCodeIcon,
  SocialFilmIcon,
  SocialHashIcon,
  SocialListenIcon,
  SocialMusicIcon,
  SocialRecordIcon,
  SocialStreamIcon,
  SocialVideoIcon,
  SocialWorkIcon,
  UsersIcon,
  type IconProps,
} from '@/components/ui/icons';

const ICONS: Record<SocialPlatform, ComponentType<IconProps>> = {
  instagram: SocialCameraIcon,
  x: CloseIcon,
  threads: SocialAtIcon,
  tiktok: SocialMusicIcon,
  youtube: SocialVideoIcon,
  twitch: SocialStreamIcon,
  bluesky: SocialCloudIcon,
  mastodon: SocialHashIcon,
  letterboxd: SocialFilmIcon,
  spotify: SocialListenIcon,
  lastfm: SocialRecordIcon,
  facebook: UsersIcon,
  linkedin: SocialWorkIcon,
  github: SocialCodeIcon,
};

/** The glyph for a place (the name is always written next to it). */
export function SocialIcon({
  platform,
  className,
}: {
  platform: SocialPlatform;
  className?: string;
}) {
  const Icon = ICONS[platform];
  return <Icon className={className} />;
}
