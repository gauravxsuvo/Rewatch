import { describe, expect, it } from 'vitest';
import { isActive, navItems } from './navigation';

const labels = (viewer: Parameters<typeof navItems>[0]) =>
  navItems(viewer).map((item) => item.label);

describe('navItems', () => {
  it('offers a visitor the places that need no account', () => {
    expect(labels(null)).toEqual(['Home', 'Explore', 'Browse', 'Moods', 'Community']);
  });

  it('adds a signed-in person’s own places, pointed at their profile', () => {
    const items = navItems({ username: 'ada', role: 'user' });
    expect(items.map((item) => item.label)).toEqual([
      'Home',
      'Explore',
      'Browse',
      'Moods',
      'Community',
      'Notifications',
      'For you',
      'People',
      'Diary',
      'Backlog',
      'Lists',
    ]);
    expect(items.find((item) => item.label === 'Diary')?.href).toBe('/@ada/diary');
    expect(items.find((item) => item.label === 'Lists')?.href).toBe('/@ada/lists');
  });

  it('opens notifications in a panel, and nothing else', () => {
    const panels = navItems({ username: 'ada', role: 'user' }).filter((item) => item.panel);
    expect(panels.map((item) => item.label)).toEqual(['Notifications']);
    expect(panels[0]!.href).toBe('/notifications');
    expect(navItems(null).some((item) => item.panel)).toBe(false);
  });

  it('gives moderators and admins, and nobody else, the moderation tools', () => {
    expect(labels({ username: 'ada', role: 'user' })).not.toContain('Moderation');
    expect(labels({ username: 'ada', role: 'moderator' })).toContain('Moderation');
    expect(labels({ username: 'ada', role: 'admin' })).toContain('Moderation');
  });

  it('keeps the same four places in the phone’s bottom bar for everyone', () => {
    const primary = navItems({ username: 'ada', role: 'admin' })
      .filter((item) => item.primary)
      .map((item) => item.label);
    expect(primary).toEqual(['Explore', 'Browse', 'Moods', 'Community']);
  });

  it('never links the same place twice', () => {
    const hrefs = navItems({ username: 'ada', role: 'admin' }).map((item) => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('isActive', () => {
  it('matches a page and the pages under it', () => {
    expect(isActive('/explore', '/explore')).toBe(true);
    expect(isActive('/discussions/some-thread', '/discussions')).toBe(true);
    expect(isActive('/moods/cozy', '/moods')).toBe(true);
  });

  it('does not confuse pages that merely share a prefix', () => {
    expect(isActive('/explorers', '/explore')).toBe(false);
    expect(isActive('/browse', '/explore')).toBe(false);
  });

  it('is Home only on the front page', () => {
    expect(isActive('/', '/')).toBe(true);
    expect(isActive('/explore', '/')).toBe(false);
  });

  it('reads a profile the same under both of its addresses', () => {
    expect(isActive('/@ada/diary', '/@ada/diary')).toBe(true);
    expect(isActive('/u/ada/diary', '/@ada/diary')).toBe(true);
    expect(isActive('/u/ada/lists/favourites', '/@ada/lists')).toBe(true);
    expect(isActive('/u/grace/diary', '/@ada/diary')).toBe(false);
  });
});
