'use client';

import type { Notification } from '@rewatch/contracts';
import Link from 'next/link';
import { Portrait } from '@/components/media/artwork';
import { ShieldIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { formatRelative } from '@/lib/format';
import { fileSrc } from '@/lib/media';
import { actorsPhrase, describe, type NotificationViewer } from '@/lib/notifications';

/** One person's portrait, or the latest few overlapping. */
function People({ actors }: { actors: Notification['actors'] }) {
  if (actors.length <= 1) {
    const [only] = actors;
    return only ? (
      <Portrait
        seed={only.id}
        name={only.displayName ?? only.username}
        src={fileSrc(only.avatarUrl)}
        size="sm"
      />
    ) : null;
  }
  return (
    <div className="flex -space-x-3 pt-0.5">
      {actors.slice(0, 3).map((actor) => (
        <Portrait
          key={actor.id}
          seed={actor.id}
          name={actor.displayName ?? actor.username}
          src={fileSrc(actor.avatarUrl)}
          size="sm"
          className="size-8! text-sm ring-2! ring-bg!"
        />
      ))}
    </div>
  );
}

/**
 * A notification as one link to what it is about; opening it marks it read. `compact` is the
 * flat row used in the slide-over panel, where the list is narrow and has no cards.
 */
export function NotificationItem({
  item,
  viewer,
  onOpen,
  compact = false,
}: {
  item: Notification;
  viewer: NotificationViewer;
  onOpen: (item: Notification) => void;
  compact?: boolean;
}) {
  const described = describe(item, viewer);
  return (
    <Link
      href={described.href}
      onClick={() => onOpen(item)}
      className={cn(
        'flex items-start rounded-xl transition-colors hover:bg-surface-2',
        compact
          ? cn('gap-3 px-3 py-3', item.read ? '' : 'bg-accent/5')
          : cn(
              'gap-4 p-4 ring-1 ring-inset',
              item.read ? 'ring-line' : 'bg-accent/5 ring-accent/30',
            ),
      )}
    >
      <div className="w-10 shrink-0">
        {item.type === 'moderation' ? (
          <span
            aria-hidden
            className="grid size-10 place-items-center rounded-full bg-danger/10 text-danger ring-1 ring-inset ring-danger/30"
          >
            <ShieldIcon className="size-5" />
          </span>
        ) : (
          <People actors={item.actors} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className={cn('leading-snug', compact ? 'text-sm' : 'text-[15px]')}>
          {item.type === 'moderation' ? (
            // A decision of the moderators has no person behind it: the sentence is the news.
            <span className="font-medium">{described.action}</span>
          ) : (
            <>
              <span className="font-medium">{actorsPhrase(item.actors, item.actorCount)}</span>{' '}
              {described.action}
              {described.subject ? (
                <>
                  {' '}
                  <span className="font-medium">{described.subject}</span>
                </>
              ) : null}
            </>
          )}
        </p>
        {described.excerpt ? (
          <p className="mt-1 line-clamp-2 break-words text-sm text-muted">“{described.excerpt}”</p>
        ) : null}
        <p className="mt-1.5 text-xs text-subtle">
          <time dateTime={item.at} suppressHydrationWarning>
            {formatRelative(item.at)}
          </time>
        </p>
      </div>
      {item.read ? null : (
        <>
          <span aria-hidden className="mt-2 size-2.5 shrink-0 rounded-full bg-accent" />
          <span className="sr-only">Unread</span>
        </>
      )}
    </Link>
  );
}
