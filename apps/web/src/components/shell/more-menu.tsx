'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useSignOut } from '@/components/auth/use-sign-out';
import {
  FlagIcon,
  InfoIcon,
  LogOutIcon,
  MenuIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
} from '@/components/ui/icons';
import { useTheme } from '@/components/use-theme';
import { cn } from '@/lib/cn';
import { isActive, type NavItem } from '@/lib/navigation';
import { NAV_ICONS } from './nav-icons';
import { NAV_GLYPH, NAV_ITEM, NAV_LABEL, NAV_TOOLTIP } from './nav-styles';

const ROW =
  'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-fg transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none';

function Row({
  href,
  onClick,
  icon,
  current,
  children,
}: {
  href?: string;
  onClick?: () => void;
  icon: ReactNode;
  current?: boolean;
  children: ReactNode;
}) {
  const inner = (
    <>
      <span className="text-muted [&>svg]:size-5">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </>
  );
  return href ? (
    <Link
      href={href}
      role="menuitem"
      tabIndex={-1}
      aria-current={current ? 'page' : undefined}
      className={cn(ROW, current && 'bg-surface-2 font-medium')}
    >
      {inner}
    </Link>
  ) : (
    <button type="button" role="menuitem" tabIndex={-1} onClick={onClick} className={ROW}>
      {inner}
    </button>
  );
}

const Rule = () => <div role="separator" className="mx-2 my-1.5 h-px bg-line" />;

/**
 * The "More" button at the foot of the side navigation and the menu it opens: settings,
 * the light/dark switch, help and signing out. On a phone it also holds the places that
 * do not fit in the bottom bar. Closes on Escape, on a click outside, and when a page opens.
 */
export function MoreMenu({ items, signedIn }: { items: NavItem[]; signedIn: boolean }) {
  const pathname = usePathname();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // The page the menu was opened on: a different page means it is closed again.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn === pathname;
  const { theme, next, toggle } = useTheme();
  const signOut = useSignOut();

  // The rows that are drawn: the phone-only places are not, from `md` up.
  function visibleRows() {
    const rows = root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [];
    return [...rows].filter((row) => row.getClientRects().length > 0);
  }

  useEffect(() => {
    if (!open) return;
    visibleRows()[0]?.focus();
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpenedOn(null);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    const rows = visibleRows();
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => {
      event.preventDefault();
      rows[(index + rows.length) % rows.length]?.focus();
    };
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        setOpenedOn(null);
        trigger.current?.focus();
        break;
      case 'ArrowDown':
        go(at + 1);
        break;
      case 'ArrowUp':
        go(at < 0 ? -1 : at - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(-1);
        break;
      case 'Tab':
        setOpenedOn(null);
        break;
    }
  }

  // What the phone's bottom bar has no room for.
  // (The notifications panel has its own bell in the header on a phone.)
  const rest = items.filter((item) => !item.primary && !item.panel);
  return (
    <div
      ref={root}
      onKeyDown={onKeyDown}
      className="relative flex flex-1 md:block md:flex-none md:px-3 md:pb-4 md:pt-2"
    >
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpenedOn(open ? null : pathname)}
        className={cn(NAV_ITEM, open && 'text-fg')}
      >
        <MenuIcon className={NAV_GLYPH} />
        <span className={NAV_LABEL}>More</span>
        {open ? null : (
          <span aria-hidden className={NAV_TOOLTIP}>
            More
          </span>
        )}
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="More"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('[role="menuitem"]')) setOpenedOn(null);
          }}
          className="fixed bottom-16 left-3 right-3 z-50 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-2xl bg-surface p-2 shadow-2xl ring-1 ring-line md:absolute md:bottom-full md:left-3 md:right-auto md:mb-1 md:w-72"
        >
          {rest.length > 0 ? (
            <div className="md:hidden">
              {rest.map((item) => {
                const Glyph = NAV_ICONS[item.icon];
                return (
                  <Row
                    key={item.href}
                    href={item.href}
                    icon={<Glyph />}
                    current={isActive(pathname, item.href)}
                  >
                    {item.label}
                  </Row>
                );
              })}
              <Rule />
            </div>
          ) : null}
          {signedIn ? (
            <Row href="/settings/profile" icon={<SettingsIcon />}>
              Settings
            </Row>
          ) : null}
          <Row onClick={toggle} icon={theme === 'light' ? <MoonIcon /> : <SunIcon />}>
            {theme ? `Switch to ${next} theme` : 'Switch appearance'}
          </Row>
          <Row href="/guidelines" icon={<InfoIcon />}>
            Community guidelines
          </Row>
          <Row href="/contact" icon={<FlagIcon />}>
            Report a problem
          </Row>
          {signedIn ? (
            <>
              <Rule />
              <Row onClick={() => void signOut()} icon={<LogOutIcon />}>
                Log out
              </Row>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
