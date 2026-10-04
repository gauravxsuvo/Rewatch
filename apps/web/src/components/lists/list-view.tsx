'use client';

import type { Comment, List, ListItem, Page } from '@rewatch/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ModerationNotice } from '@/components/moderation/moderation-notice';
import { ReportButton } from '@/components/moderation/report-dialog';
import { CommentThread } from '@/components/reviews/comment-thread';
import { LikeButton } from '@/components/reviews/like-button';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { formatDate } from '@/lib/format';
import { itemCountLabel, previewOf, subjectKey, VISIBILITY_LABEL } from '@/lib/lists';
import { profileHref } from '@/lib/media';
import { plural } from '@/lib/reviews';
import { listsApi } from './api';
import { ListEditor } from './list-editor';
import { SaveButton, ShareButton } from './list-actions';
import { ListCover } from './list-cover';
import { ListItems } from './list-items';
import { ListSearch } from './list-search';
import { useListItems } from './use-list-items';

/**
 * A list's page: its details and actions, the items (editable for the owner,
 * who also gets a search to add more), and the conversation under it.
 */
export function ListView({
  list: initial,
  items: initialItems,
  comments,
  viewer,
}: {
  list: List;
  items: Page<ListItem>;
  comments: Page<Comment>;
  viewer: { id: string; username: string } | null;
}) {
  const router = useRouter();
  const [list, setList] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commentCount, setCommentCount] = useState(initial.commentCount);
  const builder = useListItems(initial, initialItems);
  const own = viewer !== null && viewer.id === list.owner.id;
  const { meta } = builder;
  const name = list.owner.displayName ?? `@${list.owner.username}`;
  const visibility = VISIBILITY_LABEL[list.visibility];

  async function remove() {
    if (
      !window.confirm(
        'Delete this list? Its items, likes, saves and comments will be gone for good.',
      )
    ) {
      return;
    }
    setError(null);
    try {
      await listsApi.remove(list.id);
      router.push(profileHref(list.owner.username, 'lists'));
      router.refresh();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <div>
      <header className="grid gap-8 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] md:gap-10">
        <ListCover
          // (A list moderators acted on loads no items: its cover comes from the list itself.)
          preview={list.moderation ? list.preview : previewOf(builder.items, meta.coverMediaId)}
          className="max-w-sm"
        />
        <div className="min-w-0">
          <p className="text-sm text-muted">
            List by{' '}
            <Link href={profileHref(list.owner.username)} className="font-medium hover:text-fg">
              {name}
            </Link>
          </p>
          <h1 className="mt-2 font-display text-4xl leading-[1.05] [overflow-wrap:anywhere] sm:text-5xl">
            {list.title}
          </h1>
          {list.description ? (
            <p className="mt-4 max-w-2xl whitespace-pre-line text-[15px] leading-relaxed">
              {list.description}
            </p>
          ) : null}
          <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-subtle">
            <span>{itemCountLabel(meta.itemCount)}</span>
            <span aria-hidden>·</span>
            <span>Updated {formatDate(list.updatedAt)}</span>
            {list.visibility !== 'public' ? (
              <>
                <span aria-hidden>·</span>
                <span
                  title={visibility.hint}
                  className="rounded-full px-2 py-0.5 text-xs ring-1 ring-inset ring-line"
                >
                  {visibility.label}
                </span>
              </>
            ) : null}
          </p>
          {list.moderation ? (
            // Moderators acted on it: its owner reads it with a notice and can only delete it.
            <div className="mt-6 flex flex-col gap-4">
              <ModerationNotice notice={list.moderation} noun="list" />
              {own ? (
                <div>
                  <Button variant="ghost" size="sm" onClick={() => void remove()}>
                    Delete
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <LikeButton
                liked={list.likedByMe}
                count={list.likeCount}
                signedIn={viewer !== null}
                own={own}
                noun="list"
                like={() => listsApi.like(list.id)}
                unlike={() => listsApi.unlike(list.id)}
              />
              <SaveButton
                saved={list.savedByMe}
                count={list.saveCount}
                signedIn={viewer !== null}
                own={own}
                save={() => listsApi.save(list.id)}
                unsave={() => listsApi.unsave(list.id)}
              />
              <a
                href="#comments"
                className="inline-flex h-9 items-center rounded-full px-3.5 text-sm text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong"
              >
                {plural(commentCount, 'comment')}
              </a>
              <ShareButton title={list.title} />
              {own ? (
                <>
                  <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                    Edit details
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void remove()}>
                    Delete
                  </Button>
                </>
              ) : (
                <ReportButton entityType="list" entityId={list.id} signedIn={viewer !== null} />
              )}
            </div>
          )}
        </div>
      </header>

      {error ? (
        <Notice tone="danger" className="mt-6">
          {error}
        </Notice>
      ) : null}

      {list.moderation ? null : (
        <>
          <section aria-label="Items" className="mt-12">
            {own ? (
              <div className="mb-8">
                <ListSearch existing={new Set(builder.items.map(subjectKey))} onAdd={builder.add} />
                {builder.cursor ? (
                  <p className="mt-2 text-sm text-subtle">
                    New items go to the end of the list, past what is shown here.
                  </p>
                ) : null}
              </div>
            ) : null}
            {builder.error ? (
              <Notice tone="danger" className="mb-5">
                {builder.error}
              </Notice>
            ) : null}
            {builder.items.length === 0 ? (
              <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
                {own
                  ? 'This list is empty. Search above to add films, series, albums and people.'
                  : 'Nothing in this list yet.'}
              </p>
            ) : (
              <ListItems
                items={builder.items}
                ranked={list.isRanked}
                editable={own}
                coverMediaId={meta.coverMediaId}
                hasMore={builder.cursor !== null}
                loadingMore={builder.loadingMore}
                onMove={builder.move}
                onRemove={builder.remove}
                onSaveNote={builder.saveNote}
                onSetCover={builder.setCover}
                onLoadMore={() => void builder.loadMore()}
              />
            )}
          </section>

          <section className="mt-14">
            <h2 className="mb-5 font-display text-2xl">
              Comments <span className="text-base text-subtle">{commentCount}</span>
            </h2>
            <CommentThread
              subject={{ kind: 'list', id: list.id }}
              initial={comments}
              viewer={viewer}
              ownerId={list.owner.id}
              onCountChange={(delta) => setCommentCount((current) => Math.max(current + delta, 0))}
            />
          </section>
        </>
      )}

      {own && !list.moderation ? (
        <ListEditor
          open={editing}
          onClose={() => setEditing(false)}
          list={{ ...list, version: meta.version }}
          onSaved={(saved) => {
            setList(saved);
            builder.setVersion(saved.version);
            setEditing(false);
          }}
        />
      ) : null}
    </div>
  );
}
