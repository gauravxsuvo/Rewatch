'use client';

import type {
  Activity,
  ActivityItem,
  FavouriteItem,
  List,
  MediaSummary,
  UserSummary,
} from '@rewatch/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Artwork, Portrait } from '@/components/media/artwork';
import { listsApi } from '@/components/lists/api';
import { ListCover } from '@/components/lists/list-cover';
import { LikeButton } from '@/components/reviews/like-button';
import { ReviewCard } from '@/components/reviews/review-card';
import { Stars } from '@/components/tracking/stars';
import { HeartIcon, RepeatIcon } from '@/components/ui/icons';
import { activityPhrase, likeTarget } from '@/lib/activity';
import { cn } from '@/lib/cn';
import { formatDate, formatRelative } from '@/lib/format';
import { itemCountLabel, listHref } from '@/lib/lists';
import { fileSrc, mediaHref, personHref, profileHref } from '@/lib/media';
import { formatCalendarDate } from '@/lib/tracking';
import { activityApi } from './api';

const FRAME = 'rounded-2xl p-4 ring-1 ring-inset ring-line sm:p-5';

function Poster({ media, className }: { media: MediaSummary; className?: string }) {
  return (
    <Link href={mediaHref(media.address)} className={cn('block shrink-0', className)}>
      <Artwork
        seed={media.id}
        kind={media.kind}
        title={media.title}
        src={media.posterUrl}
        byline={media.byline}
        caption={media.releaseYear ? String(media.releaseYear) : null}
        sizes="96px"
      />
    </Link>
  );
}

function Title({ media }: { media: MediaSummary }) {
  return (
    <h3 className="font-display text-2xl leading-tight">
      <Link href={mediaHref(media.address)} className="hover:text-accent">
        {media.title}
      </Link>
      {media.releaseYear ? (
        <span className="ml-2 text-base text-subtle">{media.releaseYear}</span>
      ) : null}
    </h3>
  );
}

/** A small tile for a work or a person in a row of them. */
function Tile({ media, person }: ActivityItem | FavouriteItem) {
  if (media) {
    return (
      <Link href={mediaHref(media.address)} title={media.title} className="block w-14 shrink-0">
        <Artwork
          seed={media.id}
          kind={media.kind}
          title={media.title}
          src={media.posterUrl}
          byline={media.byline}
          sizes="56px"
        />
      </Link>
    );
  }
  if (person) {
    return (
      <Link href={personHref(person)} title={person.name} className="block shrink-0">
        <Portrait seed={person.id} name={person.name} src={person.imageUrl} size="md" />
      </Link>
    );
  }
  return null;
}

function ListBody({
  list,
  viewerId,
  added,
}: {
  list: List;
  viewerId: string | null;
  added?: { count: number; items: ActivityItem[] };
}) {
  const more = added ? added.count - added.items.length : 0;
  return (
    <div className={cn(FRAME, 'flex gap-4 sm:gap-5')}>
      <div className="w-28 shrink-0 sm:w-36">
        <ListCover preview={list.preview} />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="font-display text-2xl leading-tight">
          <Link href={listHref(list.owner.username, list.slug)} className="hover:text-accent">
            {list.title}
          </Link>
        </h3>
        <p className="mt-1 text-sm text-subtle">{itemCountLabel(list.itemCount)}</p>
        {list.description ? (
          <p className="mt-2 line-clamp-2 text-sm text-muted">{list.description}</p>
        ) : null}
        {added ? (
          <div className="mt-3 flex items-center gap-2">
            <ul className="flex gap-2">
              {added.items.map((item) => (
                <li key={item.media?.id ?? item.person?.id}>
                  <Tile media={item.media} person={item.person} />
                </li>
              ))}
            </ul>
            {more > 0 ? (
              <span className="text-sm text-subtle">+{more.toLocaleString('en')} more</span>
            ) : null}
          </div>
        ) : null}
        <div className="mt-3 -ml-2.5">
          <LikeButton
            liked={list.likedByMe}
            count={list.likeCount}
            signedIn={viewerId !== null}
            own={viewerId === list.owner.id}
            noun="list"
            like={() => listsApi.like(list.id)}
            unlike={() => listsApi.unlike(list.id)}
          />
        </div>
      </div>
    </div>
  );
}

function Person({ user }: { user: UserSummary }) {
  const name = user.displayName ?? user.username;
  return (
    <Link href={profileHref(user.username)} className="group flex items-center gap-3">
      <Portrait seed={user.id} name={name} src={fileSrc(user.avatarUrl)} size="md" />
      <span className="min-w-0">
        <span className="block truncate font-medium group-hover:text-accent">{name}</span>
        <span className="block truncate text-sm text-subtle">@{user.username}</span>
      </span>
    </Link>
  );
}

function ActivityLike({ activity, viewerId }: { activity: Activity; viewerId: string | null }) {
  return (
    <div className="mt-3 -ml-2.5">
      <LikeButton
        liked={activity.likedByMe}
        count={activity.likeCount}
        signedIn={viewerId !== null}
        own={viewerId === activity.actor.id}
        noun="activity"
        like={() => activityApi.like(activity.id)}
        unlike={() => activityApi.unlike(activity.id)}
      />
    </div>
  );
}

function Body({ activity, viewerId }: { activity: Activity; viewerId: string | null }): ReactNode {
  switch (activity.verb) {
    case 'logged': {
      const { entry } = activity;
      return (
        <div className={cn(FRAME, 'flex gap-4')}>
          <Poster media={entry.media} className="w-16 sm:w-20" />
          <div className="min-w-0 flex-1">
            <Title media={entry.media} />
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              {entry.rating !== null ? <Stars rating={entry.rating} className="text-base" /> : null}
              {entry.liked ? (
                <span className="inline-flex items-center gap-1 text-accent" title="Liked">
                  <HeartIcon filled className="size-4" />
                  <span className="sr-only">Liked</span>
                </span>
              ) : null}
              {entry.isRepeat ? (
                <span className="inline-flex items-center gap-1 text-subtle">
                  <RepeatIcon className="size-3.5" /> Rewatch
                </span>
              ) : null}
              <span className="text-subtle">{formatCalendarDate(entry.consumedOn)}</span>
            </p>
            {entry.note ? (
              <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-muted">
                {entry.note}
              </p>
            ) : null}
            <ActivityLike activity={activity} viewerId={viewerId} />
          </div>
        </div>
      );
    }
    case 'rated':
      return (
        <div className={cn(FRAME, 'flex gap-4')}>
          <Poster media={activity.media} className="w-16 sm:w-20" />
          <div className="min-w-0 flex-1">
            <Title media={activity.media} />
            <p className="mt-1.5">
              <Stars rating={activity.rating} className="text-xl" />
            </p>
            <ActivityLike activity={activity} viewerId={viewerId} />
          </div>
        </div>
      );
    case 'reviewed':
      return <ReviewCard review={activity.review} viewerId={viewerId} context="profile" />;
    case 'created_list':
      return <ListBody list={activity.list} viewerId={viewerId} />;
    case 'added_to_list':
      return (
        <ListBody
          list={activity.list}
          viewerId={viewerId}
          added={{ count: activity.count, items: activity.items }}
        />
      );
    case 'favourited':
      return (
        <div className={FRAME}>
          <ul className="flex flex-wrap items-end gap-3">
            {activity.items.map((item) => (
              <li key={item.media?.id ?? item.person?.id}>
                <Tile media={item.media} person={item.person} />
              </li>
            ))}
          </ul>
          <ActivityLike activity={activity} viewerId={viewerId} />
        </div>
      );
    case 'followed':
      return (
        <div className={FRAME}>
          <Person user={activity.target} />
          <ActivityLike activity={activity} viewerId={viewerId} />
        </div>
      );
  }
}

/**
 * One thing someone did: who, what and when on a line, and below it the thing
 * itself in a frame. Where the thing has a like of its own (a review, a list)
 * that is the heart shown; otherwise the activity is what is liked.
 */
export function ActivityCard({
  activity,
  viewerId,
}: {
  activity: Activity;
  viewerId: string | null;
}) {
  const { actor } = activity;
  const name = actor.displayName ?? actor.username;
  const phrase = activityPhrase(activity);
  const target = likeTarget(activity);
  const listTitle =
    activity.verb === 'added_to_list' ? (
      <Link
        href={listHref(activity.list.owner.username, activity.list.slug)}
        className="font-medium text-fg hover:text-accent"
      >
        {activity.list.title}
      </Link>
    ) : null;
  return (
    <article
      aria-label={`${name} ${phrase}`}
      data-activity-id={activity.id}
      data-like-target={target}
    >
      <header className="mb-3 flex items-center gap-3">
        <Link href={profileHref(actor.username)} aria-label={`@${actor.username}`}>
          <Portrait seed={actor.id} name={name} src={fileSrc(actor.avatarUrl)} size="sm" />
        </Link>
        <p className="min-w-0 flex-1 text-sm text-muted">
          <Link
            href={profileHref(actor.username)}
            className="font-medium text-fg hover:text-accent"
          >
            {name}
          </Link>{' '}
          {phrase}
          {listTitle ? <> {listTitle}</> : null}
        </p>
        <time
          dateTime={activity.at}
          title={formatDate(activity.at)}
          suppressHydrationWarning
          className="shrink-0 text-xs text-subtle"
        >
          {formatRelative(activity.at)}
        </time>
      </header>
      <Body activity={activity} viewerId={viewerId} />
    </article>
  );
}
