import Link from 'next/link';
import type { Me } from '@rewatch/contracts';
import { SignOutButton } from './auth/sign-out-button';
import { SuspensionBanner } from './moderation/suspension-banner';
import { NotificationBell } from './notifications/notification-bell';
import { SearchLauncher } from './search/search-palette';
import { ResendVerification } from './auth/resend-verification';
import { ThemeToggle } from './theme-toggle';
import { fileSrc, profileHref } from '@/lib/media';
import { Portrait } from './media/artwork';
import { ButtonLink } from './ui/button';
import { Wordmark } from './wordmark';

/** The places the main navigation leads to, for this visitor. */
function mainLinks(viewer: Me | null): Array<{ href: string; label: string }> {
  return [
    { href: '/explore', label: 'Explore' },
    { href: '/browse', label: 'Browse' },
    ...(viewer
      ? [
          { href: profileHref(viewer.username, 'diary'), label: 'Diary' },
          { href: profileHref(viewer.username, 'backlog'), label: 'Backlog' },
          { href: profileHref(viewer.username, 'lists'), label: 'Lists' },
          // Moderators and admins reach their tools from here.
          ...(viewer.role === 'user' ? [] : [{ href: '/admin', label: 'Moderation' }]),
        ]
      : []),
  ];
}

const LINK = 'text-sm font-medium text-muted transition-colors hover:text-fg';

export function SiteHeader({ viewer }: { viewer: Me | null }) {
  const links = mainLinks(viewer);
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
        <div className="flex items-center gap-6 sm:gap-8">
          <Wordmark />
          {/* From the sm breakpoint on, the links sit beside the wordmark; on a phone they get a row of their own below. */}
          <nav aria-label="Main" className="hidden items-center gap-6 sm:flex">
            {links.map((link) => (
              <Link key={link.href} href={link.href} className={LINK}>
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
        <nav aria-label="Account" className="flex items-center gap-1 sm:gap-2">
          <SearchLauncher />
          <ThemeToggle />
          {viewer ? (
            <>
              <NotificationBell />
              <Link
                href="/settings/profile"
                className="hidden text-sm font-medium text-muted transition-colors hover:text-fg sm:block"
              >
                Settings
              </Link>
              <Link
                href={profileHref(viewer.username)}
                className="flex items-center gap-2 rounded-full py-1 pl-1 pr-1 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg sm:pr-3"
              >
                <Portrait
                  seed={viewer.id}
                  name={viewer.displayName ?? viewer.username}
                  src={fileSrc(viewer.avatarUrl)}
                  size="sm"
                  className="size-7! text-sm"
                />
                <span className="sr-only sm:not-sr-only">@{viewer.username}</span>
              </Link>
              <SignOutButton />
            </>
          ) : (
            <>
              <ButtonLink href="/login" variant="ghost" size="sm">
                Log in
              </ButtonLink>
              <ButtonLink href="/signup" size="sm">
                Sign up
              </ButtonLink>
            </>
          )}
        </nav>
      </div>
      <nav aria-label="Main" className="border-t border-line sm:hidden">
        <div className="mx-auto flex max-w-6xl items-center gap-6 overflow-x-auto whitespace-nowrap px-5">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className={`${LINK} py-3`}>
              {link.label}
            </Link>
          ))}
        </div>
      </nav>
      {viewer ? <SuspensionBanner viewer={viewer} /> : null}
      {viewer && !viewer.emailVerified ? (
        <div className="border-t border-line bg-surface">
          <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2 text-sm text-muted sm:px-8">
            <span>
              Confirm your email — we sent a link to{' '}
              <span className="font-medium text-fg">{viewer.email}</span>.
            </span>
            <ResendVerification />
          </p>
        </div>
      ) : null}
    </header>
  );
}
