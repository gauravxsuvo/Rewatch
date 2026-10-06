import type { List, MediaSummary, MemberHit, PersonSummary, ReviewHit } from '@rewatch/contracts';
import Link from 'next/link';
import { Artwork, Portrait } from '@/components/media/artwork';
import { MediaCard, MediaGrid } from '@/components/media/media-card';
import { ListCard } from '@/components/lists/list-card';
import { Stars } from '@/components/tracking/stars';
import { HeartIcon } from '@/components/ui/icons';
import { formatDate } from '@/lib/format';
import { fileSrc, mediaHref, personHref, profileHref } from '@/lib/media';
import { reviewHref } from '@/lib/reviews';
import { artistLabel } from '@/lib/search';
import { Marked } from './marked';

/** Films, series, albums and songs, as cards (albums and songs are square). */
export function WorkResults({ works }: { works: MediaSummary[] }) {
  const square =
    works.length > 0 && works.every((work) => work.kind === 'album' || work.kind === 'track');
  return (
    <MediaGrid shape={square ? 'square' : 'poster'}>
      {works.map((work) => (
        <MediaCard key={work.id} media={work} uniform={!square} />
      ))}
    </MediaGrid>
  );
}

/**
 * People, bands and studios of the catalog. In the artists tab every row says what it is in
 * music (an artist or a band); in the cast and crew tab, what it is on screen.
 */
export function PeopleResults({
  people,
  q,
  scope,
}: {
  people: PersonSummary[];
  q: string;
  scope?: 'artists';
}) {
  return (
    <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
      {people.map((person) => (
        <li key={person.id}>
          <Link href={personHref(person)} className="group flex items-center gap-3 px-4 py-3">
            <Portrait seed={person.id} name={person.name} src={person.imageUrl} size="sm" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium group-hover:text-accent">
                <Marked text={person.name} query={q} />
              </span>
              <span className="block truncate text-sm text-subtle">
                {scope === 'artists'
                  ? artistLabel(person)
                  : person.domain === 'music'
                    ? artistLabel(person)
                    : person.kind === 'group'
                      ? 'Studio or group'
                      : 'Film and series'}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Members of Rewatch: their name, handle, and whether the profile asks to be followed. */
export function MemberResults({ members, q }: { members: MemberHit[]; q: string }) {
  return (
    <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
      {members.map((member) => (
        <li key={member.id}>
          <Link
            href={profileHref(member.username)}
            className="group flex items-center gap-3 px-4 py-3"
          >
            <Portrait
              seed={member.id}
              name={member.displayName ?? member.username}
              src={fileSrc(member.avatarUrl)}
              size="sm"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium group-hover:text-accent">
                <Marked text={member.displayName ?? member.username} query={q} />
              </span>
              <span className="block truncate text-sm text-subtle">
                @<Marked text={member.username} query={q} />
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-3 text-sm text-subtle">
              {member.isPrivate ? (
                <span className="rounded-full px-2 py-0.5 text-xs ring-1 ring-inset ring-line">
                  Private
                </span>
              ) : null}
              {member.followers > 0 ? (
                <span>
                  {member.followers.toLocaleString('en')}{' '}
                  {member.followers === 1 ? 'follower' : 'followers'}
                </span>
              ) : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Public lists, as the cards a profile shows. */
export function ListResults({ lists }: { lists: List[] }) {
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
      {lists.map((list) => (
        <ListCard key={list.id} list={list} />
      ))}
    </div>
  );
}

/** Reviews that matched, with the stretch of text that did. */
export function ReviewResults({ reviews, q }: { reviews: ReviewHit[]; q: string }) {
  return (
    <ul className="flex flex-col divide-y divide-line rounded-xl ring-1 ring-line">
      {reviews.map((review) => (
        <li key={review.id} className="relative flex gap-4 p-4">
          <Link href={mediaHref(review.media.address)} className="w-14 shrink-0" tabIndex={-1}>
            <Artwork
              seed={review.media.id}
              kind={review.media.kind}
              title={review.media.title}
              src={review.media.posterUrl}
              byline={review.media.byline}
              sizes="64px"
            />
          </Link>
          <div className="min-w-0 flex-1">
            <p className="text-sm">
              <Link
                href={reviewHref(review.author.username, review.id)}
                className="font-medium after:absolute after:inset-0 hover:text-accent"
              >
                {review.media.title}
                {review.media.releaseYear ? (
                  <span className="font-normal text-subtle"> ({review.media.releaseYear})</span>
                ) : null}
              </Link>{' '}
              <span className="text-subtle">
                review by{' '}
                <span className="font-medium text-muted">
                  {review.author.displayName ?? review.author.username}
                </span>
              </span>
            </p>
            {review.rating !== null ? <Stars rating={review.rating} className="mt-1" /> : null}
            <p className="mt-1.5 text-[15px] leading-relaxed text-muted">
              <Marked text={review.snippet} query={q} />
            </p>
            <p className="mt-2 flex items-center gap-3 text-xs text-subtle">
              <span>{formatDate(review.publishedAt)}</span>
              {review.likeCount > 0 ? (
                <span className="inline-flex items-center gap-1">
                  <HeartIcon className="size-3.5" />
                  {review.likeCount.toLocaleString('en')}
                  <span className="sr-only"> likes</span>
                </span>
              ) : null}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
