import type { Me } from '@rewatch/contracts';
import { profileHref } from './media';

/** Which glyph a link wears in the side navigation (the icons live with the component). */
export type NavIcon =
  | 'home'
  | 'explore'
  | 'browse'
  | 'moods'
  | 'community'
  | 'notifications'
  | 'forYou'
  | 'people'
  | 'diary'
  | 'backlog'
  | 'lists'
  | 'moderation';

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  /** Stays in the phone's bottom bar; the others wait in its More menu. */
  primary: boolean;
  /** Groups are set apart by a rule in the side navigation. */
  group: 'discover' | 'yours' | 'staff';
  /** Opens a panel over the page instead of going to `href` (which stays as the direct link). */
  panel?: 'notifications';
}

/** The places the side navigation leads to, for this visitor. */
export function navItems(viewer: Pick<Me, 'username' | 'role'> | null): NavItem[] {
  const discover: NavItem[] = [
    { href: '/', label: 'Home', icon: 'home', primary: false, group: 'discover' },
    { href: '/explore', label: 'Explore', icon: 'explore', primary: true, group: 'discover' },
    { href: '/browse', label: 'Browse', icon: 'browse', primary: true, group: 'discover' },
    { href: '/moods', label: 'Moods', icon: 'moods', primary: true, group: 'discover' },
    {
      href: '/discussions',
      label: 'Community',
      icon: 'community',
      primary: true,
      group: 'discover',
    },
  ];
  if (!viewer) return discover;

  const yours: NavItem[] = [
    {
      href: '/notifications',
      label: 'Notifications',
      icon: 'notifications',
      primary: false,
      group: 'yours',
      panel: 'notifications',
    },
    { href: '/for-you', label: 'For you', icon: 'forYou', primary: false, group: 'yours' },
    { href: '/people', label: 'People', icon: 'people', primary: false, group: 'yours' },
    {
      href: profileHref(viewer.username, 'diary'),
      label: 'Diary',
      icon: 'diary',
      primary: false,
      group: 'yours',
    },
    {
      href: profileHref(viewer.username, 'backlog'),
      label: 'Backlog',
      icon: 'backlog',
      primary: false,
      group: 'yours',
    },
    {
      href: profileHref(viewer.username, 'lists'),
      label: 'Lists',
      icon: 'lists',
      primary: false,
      group: 'yours',
    },
  ];
  // Moderators and admins reach their tools from here.
  const staff: NavItem[] =
    viewer.role === 'user'
      ? []
      : [
          {
            href: '/admin',
            label: 'Moderation',
            icon: 'moderation',
            primary: false,
            group: 'staff',
          },
        ];
  return [...discover, ...yours, ...staff];
}

/**
 * Whether a link is the page being read. A profile is served from `/u/<name>` behind the
 * `/@<name>` address people see, and the router can report either one.
 */
export function isActive(pathname: string, href: string): boolean {
  const here = pathname.replace(/^\/u\//, '/@');
  if (href === '/') return here === '/';
  return here === href || here.startsWith(`${href}/`);
}
