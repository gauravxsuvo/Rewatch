'use client';

import type { Notification, Page, UnreadCount } from '@rewatch/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { CloseIcon, SettingsIcon } from '@/components/ui/icons';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import { badgeLabel, type NotificationViewer } from '@/lib/notifications';
import { notificationsApi, onUnread } from './api';
import { NotificationList } from './notification-list';
import { NotificationSkeleton } from './notification-skeleton';

/** How often an open tab asks how many notifications are waiting. */
const POLL_MS = 60_000;

interface PanelState {
  /** Whether there is a signed-in person to show notifications to. */
  enabled: boolean;
  open: boolean;
  unread: UnreadCount | null;
  toggle: () => void;
  close: () => void;
  /** Asks for the first page again (after a failure). */
  reload: () => void;
}

const inert: PanelState = {
  enabled: false,
  open: false,
  unread: null,
  toggle: () => {},
  close: () => {},
  reload: () => {},
};

const PanelContext = createContext<PanelState>(inert);

/** The notification panel's state, and the unread count both of its buttons show. */
export function useNotificationsPanel(): PanelState {
  return useContext(PanelContext);
}

/**
 * Holds the unread count (asked for when the page appears, once a minute while the tab is
 * visible, when the tab comes back, and whenever the list changes it) and whether the
 * notification panel is open, and draws the panel. Opening it on one page and then going to
 * another closes it, so following a notification leaves the panel behind.
 */
export function NotificationsProvider({
  viewer,
  children,
}: {
  viewer: NotificationViewer | null;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const signedIn = viewer !== null;
  // The page the panel was opened on: a different page means it is closed again.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  // Each opening (and each retry) asks for the first page afresh.
  const [asks, setAsks] = useState(0);
  const [unread, setUnread] = useState<UnreadCount | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const open = signedIn && openedOn === pathname;

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    async function refresh() {
      if (document.visibilityState === 'hidden') return;
      try {
        const next = await notificationsApi.unreadCount();
        if (active) setUnread(next);
      } catch {
        // A missed poll is not worth a message; the next one tries again.
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => void refresh();
    document.addEventListener('visibilitychange', onVisible);
    const stopListening = onUnread((next) => setUnread(next));
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      stopListening();
    };
  }, [signedIn]);

  const state = useMemo<PanelState>(() => {
    function close() {
      setOpenedOn(null);
      returnTo.current?.focus();
    }
    return {
      enabled: signedIn,
      open,
      unread,
      close,
      reload: () => setAsks((count) => count + 1),
      toggle: () => {
        if (open) return close();
        returnTo.current = document.activeElement as HTMLElement | null;
        setAsks((count) => count + 1);
        setOpenedOn(pathname);
      },
    };
  }, [signedIn, open, unread, pathname]);

  return (
    <PanelContext.Provider value={state}>
      {children}
      {viewer ? <NotificationsPanel viewer={viewer} asks={asks} /> : null}
    </PanelContext.Provider>
  );
}

/** The count on a bell or a navigation item; nothing when there is none. */
export function UnreadBadge({
  unread,
  className,
}: {
  unread: UnreadCount | null;
  className?: string;
}) {
  if (!unread || unread.count === 0) return null;
  return (
    <span
      aria-hidden
      className={cn(
        'flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-accent-fg ring-2 ring-bg',
        className,
      )}
    >
      {badgeLabel(unread)}
    </span>
  );
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
] as const;

type Filter = (typeof FILTERS)[number]['id'];

type Loaded = { key: string; page: Page<Notification> | null; error: string | null };

/**
 * The notifications, sliding out from the side navigation (up from the bottom on a phone).
 * The page `/notifications` stays for direct links; this is where people read them.
 */
function NotificationsPanel({ viewer, asks }: { viewer: NotificationViewer; asks: number }) {
  const { open, close, reload } = useNotificationsPanel();
  const [filter, setFilter] = useState<Filter>('all');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  const wanted = open ? `${asks}:${filter}` : null;
  const current = loaded?.key === wanted ? loaded : null;

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    notificationsApi
      .list({ unread: filter === 'unread' })
      .then((page) => live && setLoaded({ key: wanted, page, error: null }))
      .catch(
        (failure) => live && setLoaded({ key: wanted, page: null, error: errorMessage(failure) }),
      );
    return () => {
      live = false;
    };
  }, [wanted, filter]);

  // Escape closes it from anywhere; the focus starts on the close button.
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') closeRef.current();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      {open ? <div aria-hidden onClick={close} className="fixed inset-0 z-[44]" /> : null}
      <aside
        aria-label="Notifications"
        inert={!open}
        className={cn(
          'fixed inset-x-0 bottom-14 top-0 z-[45] flex flex-col bg-bg shadow-2xl ring-1 ring-line',
          'transition-[transform,visibility] duration-200 ease-out',
          'md:inset-x-auto md:bottom-0 md:left-[72px] md:w-[26rem] md:rounded-r-2xl xl:left-60',
          open
            ? 'visible translate-x-0 translate-y-0'
            : 'invisible max-md:translate-y-full md:-translate-x-full',
        )}
      >
        <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-5">
          <h2 className="font-display text-2xl">Notifications</h2>
          <div className="flex items-center gap-1">
            <Link
              href="/settings/notifications"
              aria-label="Choose what you hear about"
              title="Choose what you hear about"
              className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              <SettingsIcon className="size-5" />
            </Link>
            <button
              ref={closeButton}
              type="button"
              onClick={close}
              aria-label="Close notifications"
              className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              <CloseIcon className="size-5" />
            </button>
          </div>
        </div>

        <div role="group" aria-label="Show" className="flex gap-2 px-5 pb-3">
          {FILTERS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={filter === option.id}
              onClick={() => setFilter(option.id)}
              className={cn(
                'h-8 rounded-full px-3.5 text-sm font-medium transition-colors',
                filter === option.id
                  ? 'bg-fg text-bg'
                  : 'text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-6">
          {current === null ? (
            <NotificationSkeleton />
          ) : current.page ? (
            <NotificationList
              compact
              initial={current.page}
              unreadOnly={filter === 'unread'}
              viewer={viewer}
              empty={
                <div className="px-6 py-14 text-center">
                  <p className="font-display text-xl">
                    {filter === 'unread' ? 'You’re all caught up' : 'Nothing yet'}
                  </p>
                  <p className="mx-auto mt-2 max-w-xs text-sm text-muted">
                    {filter === 'unread'
                      ? 'Nothing new since you last looked.'
                      : 'When someone follows you, likes or comments on what you share, or mentions you, it shows up here.'}
                  </p>
                </div>
              }
            />
          ) : (
            <div className="space-y-3 px-3 pt-2">
              <Notice tone="danger">{current.error}</Notice>
              <Button variant="secondary" size="sm" onClick={reload}>
                Try again
              </Button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
