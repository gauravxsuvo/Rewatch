import type { Comment, ListItem, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { ListView } from '@/components/lists/list-view';
import { apiServer } from '@/lib/api/server';
import { itemCountLabel } from '@/lib/lists';
import { getList } from '@/lib/lists-data';
import { preview } from '@/lib/og-meta';
import { excerpt } from '@/lib/reviews';
import { getViewer } from '@/lib/session';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/lists/[slug]'>): Promise<Metadata> {
  const { username, slug } = await params;
  const list = await getList(username, slug);
  const author = list.owner.displayName ?? `@${list.owner.username}`;
  const title = `${list.title}, a list by ${author}`;
  const description = list.description
    ? excerpt(list.description, 180).text
    : `${itemCountLabel(list.itemCount)} · a list on Rewatch.`;
  return {
    title,
    description,
    ...preview({
      title,
      description,
      path: `/og/list/${list.id}`,
      alt: `${list.title}, a list on Rewatch`,
    }),
    // Unlisted means "by link only": keep it out of search engines too.
    ...(list.visibility === 'unlisted' ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function ListPage({ params }: PageProps<'/u/[username]/lists/[slug]'>) {
  const { username, slug } = await params;
  const list = await getList(username, slug);
  const viewer = await getViewer().catch(() => null);
  const empty = { items: [], nextCursor: null };
  // A list moderators acted on is only its owner's to read: no items, no thread (both are out of reach).
  const [items, comments] = list.moderation
    ? [empty satisfies Page<ListItem>, empty satisfies Page<Comment>]
    : await Promise.all([
        apiServer<Page<ListItem>>(`/lists/${list.id}/items?limit=100`),
        // A failing thread must not take the list down with it.
        apiServer<Page<Comment>>(`/lists/${list.id}/comments?limit=20`).catch(
          () => empty satisfies Page<Comment>,
        ),
      ]);

  return (
    <div className="mx-auto w-full max-w-4xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ListView
        list={list}
        items={items}
        comments={comments}
        viewer={viewer ? { id: viewer.id, username: viewer.username } : null}
      />
    </div>
  );
}
