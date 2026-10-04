import type { DiscussionSummary } from '@rewatch/contracts';
import Link from 'next/link';
import { ArrowUpIcon, CommentIcon, EyeOffIcon } from '@/components/ui/icons';
import { formatRelative } from '@/lib/format';
import {
  aboutHref,
  aboutName,
  badgesOf,
  discussionHref,
  repliesLabel,
  votesLabel,
} from '@/lib/discussions';
import { profileHref } from '@/lib/media';
import { cn } from '@/lib/cn';

const BADGE =
  'rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted ring-1 ring-inset ring-line';

/**
 * One discussion in a list: its title, who started it and when, and how much is going on.
 * No text: a list can never give anything away. `showAbout` names the work or person (the
 * community page; on a work's own page it would only repeat the heading).
 */
export function DiscussionRow({
  item,
  showAbout,
}: {
  item: DiscussionSummary;
  showAbout: boolean;
}) {
  const author = item.author.displayName ?? item.author.username;
  const badges = badgesOf(item);
  return (
    <li className="flex gap-4 py-4">
      <div
        className="flex w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl bg-surface-2 py-2 text-sm tabular-nums text-muted"
        aria-label={votesLabel(item.voteCount)}
      >
        <ArrowUpIcon className="size-4" />
        {item.voteCount}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="font-medium leading-snug">
          <Link href={discussionHref(item.id)} className="hover:text-accent">
            {item.title}
          </Link>
        </h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          {showAbout ? (
            <>
              <Link
                href={aboutHref(item.subject)}
                className="font-medium text-fg hover:text-accent"
              >
                {aboutName(item.subject)}
              </Link>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <span>
            by{' '}
            <Link href={profileHref(item.author.username)} className="hover:text-fg">
              {author}
            </Link>
          </span>
          <span aria-hidden="true">·</span>
          <time dateTime={item.lastActivityAt}>{formatRelative(item.lastActivityAt)}</time>
          <span aria-hidden="true">·</span>
          <Link
            href={`${discussionHref(item.id)}#comments`}
            className="inline-flex items-center gap-1 hover:text-fg"
          >
            <CommentIcon className="size-3.5" />
            {repliesLabel(item.replyCount)}
          </Link>
        </p>
        {badges.length > 0 ? (
          <p className="mt-2 flex flex-wrap gap-1.5">
            {badges.map((badge) => (
              <span
                key={badge}
                className={cn(BADGE, badge === 'Pinned' && 'text-accent ring-accent/40')}
              >
                {badge === 'Spoilers' ? (
                  <span className="inline-flex items-center gap-1">
                    <EyeOffIcon className="size-3" />
                    Spoilers
                  </span>
                ) : (
                  badge
                )}
              </span>
            ))}
          </p>
        ) : null}
      </div>
    </li>
  );
}
