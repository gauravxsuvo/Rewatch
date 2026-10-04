import Link from 'next/link';
import type { Me } from '@rewatch/contracts';
import { SuspensionBanner } from './moderation/suspension-banner';
import { NotificationBell } from './notifications/notification-bell';
import { SearchLauncher } from './search/search-palette';
import { ResendVerification } from './auth/resend-verification';
import { fileSrc, profileHref } from '@/lib/media';
import { Portrait } from './media/artwork';
import { ButtonLink } from './ui/button';
import { Wordmark } from './wordmark';

/**
 * The bar across the top of the page: search, and the account. Where to go next lives in
 * the side navigation (`shell/app-nav.tsx`), and settings and signing out in its More menu.
 * The wordmark is here only on a phone; from `md` it sits at the head of the side navigation.
 */
export function SiteHeader({ viewer }: { viewer: Me | null }) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-5 sm:px-8">
        <div className="md:hidden">
          <Wordmark />
        </div>
        <SearchLauncher />
        <nav aria-label="Account" className="ml-auto flex items-center gap-1 sm:gap-2">
          {viewer ? (
            <>
              <NotificationBell />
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
                <span className="sr-only max-w-40 truncate sm:not-sr-only">@{viewer.username}</span>
              </Link>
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
      {viewer ? <SuspensionBanner viewer={viewer} /> : null}
      {viewer && !viewer.emailVerified ? (
        <div className="border-t border-line bg-surface">
          <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2 text-sm text-muted sm:px-8">
            <span>
              Confirm your email. We sent a link to{' '}
              <span className="font-medium text-fg">{viewer.email}</span>.
            </span>
            <ResendVerification />
          </p>
        </div>
      ) : null}
    </header>
  );
}
