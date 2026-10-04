import type { ComponentType } from 'react';
import {
  BellIcon,
  BookmarkIcon,
  ChatIcon,
  CompassIcon,
  GridIcon,
  HomeIcon,
  ListIcon,
  NotebookIcon,
  ShieldIcon,
  SmileIcon,
  SparklesIcon,
  UsersIcon,
  type IconProps,
} from '@/components/ui/icons';
import type { NavIcon } from '@/lib/navigation';

export const NAV_ICONS: Record<NavIcon, ComponentType<IconProps>> = {
  home: HomeIcon,
  explore: CompassIcon,
  browse: GridIcon,
  moods: SmileIcon,
  community: ChatIcon,
  notifications: BellIcon,
  forYou: SparklesIcon,
  people: UsersIcon,
  diary: NotebookIcon,
  backlog: BookmarkIcon,
  lists: ListIcon,
  moderation: ShieldIcon,
};
