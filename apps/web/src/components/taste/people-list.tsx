import type { TastePeople } from '@rewatch/contracts';
import Link from 'next/link';
import { Portrait } from '@/components/media/artwork';
import { FollowButton } from '@/components/profile/follow-button';
import { fileSrc, profileHref } from '@/lib/media';
import { favouritesLine, matchHref, scoreWord } from '@/lib/taste';
import { ScoreRing } from './match-view';

/** The people whose taste is closest to the viewer's, each with the score, what they share and a follow button. */
export function PeopleList({ items }: { items: TastePeople['items'] }) {
  return (
    <ul className="space-y-4">
      {items.map((item) => {
        const { user } = item;
        const shared = favouritesLine(item.lovedTogether);
        return (
          <li
            key={user.id}
            className="flex flex-col gap-4 rounded-2xl p-5 ring-1 ring-line sm:flex-row sm:items-center"
          >
            <div className="flex min-w-0 flex-1 items-center gap-4">
              <Link href={profileHref(user.username)} aria-label={`@${user.username}'s profile`}>
                <Portrait
                  seed={user.id}
                  name={user.displayName ?? user.username}
                  src={fileSrc(user.avatarUrl)}
                  size="md"
                />
              </Link>
              <div className="min-w-0">
                <p className="truncate font-medium">
                  <Link href={profileHref(user.username)} className="hover:underline">
                    {user.displayName ?? `@${user.username}`}
                  </Link>
                  {user.displayName ? (
                    <span className="font-normal text-subtle"> · @{user.username}</span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-sm text-muted">
                  {scoreWord(item.score)}
                  {shared ? ` · ${shared}` : ''}
                </p>
                {item.traits.length > 0 ? (
                  <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="What you have in common">
                    {item.traits.map((trait) => (
                      <li
                        key={trait}
                        className="rounded-full px-2.5 py-0.5 text-xs text-muted ring-1 ring-inset ring-line"
                      >
                        {trait}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
            <div className="flex items-center justify-between gap-4 sm:justify-end">
              <ScoreRing score={item.score} size="sm" />
              <div className="flex flex-col items-end gap-2">
                <FollowButton username={user.username} initial="none" signedIn />
                <Link
                  href={matchHref(user.username)}
                  className="text-sm font-medium text-muted underline-offset-4 hover:text-fg hover:underline"
                >
                  See the match
                </Link>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
