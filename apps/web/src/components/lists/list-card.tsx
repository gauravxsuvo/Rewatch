import type { List } from '@rewatch/contracts';
import Link from 'next/link';
import { CommentIcon, HeartIcon } from '@/components/ui/icons';
import { itemCountLabel, listHref, VISIBILITY_LABEL } from '@/lib/lists';
import { ListCover } from './list-cover';

/**
 * A list in a grid: its cover, title, who made it, and how much there is to
 * see. Visibility is shown only to the owner, for lists that are not public.
 */
export function ListCard({
  list,
  showOwner = true,
  showVisibility = false,
}: {
  list: List;
  showOwner?: boolean;
  showVisibility?: boolean;
}) {
  const badge =
    showVisibility && list.visibility !== 'public' ? VISIBILITY_LABEL[list.visibility] : null;
  return (
    <article className="group relative min-w-0">
      <ListCover
        preview={list.preview}
        className="transition-transform duration-200 group-hover:-translate-y-0.5"
      />
      <h3 className="mt-3 truncate font-display text-xl leading-tight">
        <Link
          href={listHref(list.owner.username, list.slug)}
          className="after:absolute after:inset-0 hover:text-accent"
        >
          {list.title}
        </Link>
      </h3>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-subtle">
        {showOwner ? <span className="truncate">by @{list.owner.username}</span> : null}
        <span>{itemCountLabel(list.itemCount)}</span>
        {list.likeCount > 0 ? (
          <span className="inline-flex items-center gap-1" title="Likes">
            <HeartIcon className="size-3.5" />
            {list.likeCount.toLocaleString('en')}
            <span className="sr-only"> likes</span>
          </span>
        ) : null}
        {list.commentCount > 0 ? (
          <span className="inline-flex items-center gap-1" title="Comments">
            <CommentIcon className="size-3.5" />
            {list.commentCount.toLocaleString('en')}
            <span className="sr-only"> comments</span>
          </span>
        ) : null}
        {badge ? (
          <span className="rounded-full px-2 py-0.5 text-xs ring-1 ring-inset ring-line">
            {badge.label}
          </span>
        ) : null}
      </p>
      {list.description ? (
        <p className="mt-1.5 line-clamp-2 text-sm text-muted">{list.description}</p>
      ) : null}
    </article>
  );
}
