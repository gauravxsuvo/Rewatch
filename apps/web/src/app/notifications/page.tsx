import type { Notification, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { NotificationList } from '@/components/notifications/notification-list';
import { FilterChips } from '@/components/tracking/filter-chips';
import { ButtonLink } from '@/components/ui/button';
import { apiServer } from '@/lib/api/server';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Notifications', robots: { index: false } };

export default async function NotificationsPage({ searchParams }: PageProps<'/notifications'>) {
  const viewer = await requireViewer('/notifications');
  const { filter } = await searchParams;
  const unreadOnly = (Array.isArray(filter) ? filter[0] : filter) === 'unread';
  const initial = await apiServer<Page<Notification>>(
    `/notifications?limit=20${unreadOnly ? '&unread=true' : ''}`,
  );
  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <p className="text-sm text-muted">@{viewer.username}</p>
          <h1 className="mt-1 font-display text-4xl leading-tight sm:text-5xl">Notifications</h1>
        </div>
        <Link
          href="/settings/notifications"
          className="text-sm font-medium text-muted underline-offset-4 hover:text-fg hover:underline"
        >
          Choose what you hear about
        </Link>
      </div>

      <div className="mt-8">
        <FilterChips
          label="Show"
          chips={[
            { label: 'All', href: '/notifications', active: !unreadOnly },
            { label: 'Unread', href: '/notifications?filter=unread', active: unreadOnly },
          ]}
        />
      </div>

      <div className="mt-8">
        <NotificationList
          initial={initial}
          unreadOnly={unreadOnly}
          viewer={{ id: viewer.id, username: viewer.username }}
          empty={
            <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
              <p className="font-display text-2xl">
                {unreadOnly ? 'You’re all caught up' : 'Nothing yet'}
              </p>
              <p className="mx-auto mt-2 max-w-md text-muted">
                {unreadOnly
                  ? 'Nothing new since you last looked.'
                  : 'When someone follows you, likes or comments on what you share, or mentions you, it shows up here.'}
              </p>
              {unreadOnly ? null : (
                <div className="mt-6 flex justify-center">
                  <ButtonLink href={`/@${viewer.username}`} variant="secondary">
                    Your profile
                  </ButtonLink>
                </div>
              )}
            </div>
          }
        />
      </div>
    </div>
  );
}
