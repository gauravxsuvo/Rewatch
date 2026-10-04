'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { UnreadBadge, useNotificationsPanel } from '@/components/notifications/notifications-panel';
import { cn } from '@/lib/cn';
import { bellLabel } from '@/lib/notifications';
import { isActive, type NavItem } from '@/lib/navigation';
import { Wordmark } from '../wordmark';
import { MoreMenu } from './more-menu';
import { NAV_ICONS } from './nav-icons';
import { NAV_GLYPH, NAV_ITEM, NAV_ITEM_ACTIVE, NAV_LABEL, NAV_TOOLTIP } from './nav-styles';

/**
 * The site's navigation. A rail down the left edge on a wide screen (glyph and label from
 * `xl`, glyphs alone below it) and a bar along the bottom on a phone, where only the
 * `primary` places fit and the rest wait in the More menu. Search and the account sit in
 * the header, not here.
 */
export function AppNav({ items, signedIn }: { items: NavItem[]; signedIn: boolean }) {
  const pathname = usePathname();
  const panel = useNotificationsPanel();
  return (
    <div className="fixed inset-x-0 bottom-0 z-50 flex h-14 border-t border-line bg-bg md:inset-y-0 md:right-auto md:h-auto md:w-[72px] md:flex-col md:border-r md:border-t-0 xl:w-60">
      <div className="hidden h-[calc(4rem+1px)] shrink-0 items-center justify-center border-b border-line md:flex xl:justify-start xl:px-6">
        <span className="xl:hidden">
          <Wordmark compact />
        </span>
        <span className="hidden xl:block">
          <Wordmark />
        </span>
      </div>

      <nav
        aria-label="Main"
        className="flex flex-[4] md:min-h-0 md:flex-1 md:flex-col md:px-3 md:py-4 md:[@media(max-height:44rem)]:overflow-y-auto"
      >
        <ul className="flex flex-1 md:flex-none md:flex-col md:gap-1">
          {items.map((item, index) => {
            const Glyph = NAV_ICONS[item.icon];
            // A panel item is "current" while its panel is open, not by the page it would lead to.
            const active = item.panel ? panel.open : isActive(pathname, item.href);
            const startsGroup = index > 0 && items[index - 1]!.group !== item.group;
            return (
              <li
                key={item.href}
                className={cn(
                  'flex flex-1 md:block md:flex-none',
                  !item.primary && 'max-md:hidden',
                )}
              >
                {startsGroup ? (
                  <div aria-hidden className="mx-3 mb-2 mt-1 hidden h-px bg-line md:block" />
                ) : null}
                {item.panel ? (
                  <button
                    type="button"
                    onClick={panel.toggle}
                    aria-haspopup="dialog"
                    aria-expanded={panel.open}
                    aria-label={bellLabel(panel.unread)}
                    className={cn(NAV_ITEM, active && NAV_ITEM_ACTIVE)}
                  >
                    <span className="relative">
                      <Glyph className={cn(NAV_GLYPH, active && 'text-accent')} />
                      <UnreadBadge unread={panel.unread} className="absolute -right-2 -top-1.5" />
                    </span>
                    <span aria-hidden className={NAV_LABEL}>
                      {item.label}
                    </span>
                    <span aria-hidden className={NAV_TOOLTIP}>
                      {item.label}
                    </span>
                  </button>
                ) : (
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(NAV_ITEM, active && NAV_ITEM_ACTIVE)}
                  >
                    <Glyph className={cn(NAV_GLYPH, active && 'text-accent')} />
                    <span className={NAV_LABEL}>{item.label}</span>
                    <span aria-hidden className={NAV_TOOLTIP}>
                      {item.label}
                    </span>
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <MoreMenu items={items} signedIn={signedIn} />
    </div>
  );
}
