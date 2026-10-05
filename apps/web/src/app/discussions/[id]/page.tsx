import type { Comment, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { preview } from '@/lib/og-meta';
import { DiscussionView } from '@/components/discussions/discussion-view';
import { apiServer } from '@/lib/api/server';
import { aboutName, discussionHref } from '@/lib/discussions';
import { getDiscussion } from '@/lib/discussions-data';
import { excerpt } from '@/lib/reviews';
import { getViewer } from '@/lib/session';

export async function generateMetadata({
  params,
}: PageProps<'/discussions/[id]'>): Promise<Metadata> {
  const discussion = await getDiscussion((await params).id);
  const about = aboutName(discussion.subject);
  const title = `${discussion.title} · ${about}`;
  // A spoiler discussion's text is never put in a preview: the description is generic for everyone.
  const description =
    discussion.body && !discussion.containsSpoilers
      ? excerpt(discussion.body, 180).text
      : `A discussion about ${about} on Rewatch.`;
  return {
    title,
    description,
    ...preview({ title, description, alt: 'A discussion on Rewatch' }),
    alternates: { canonical: discussionHref(discussion.id) },
  };
}

export default async function DiscussionPage({ params }: PageProps<'/discussions/[id]'>) {
  const { id } = await params;
  const discussion = await getDiscussion(id);
  const viewer = await getViewer().catch(() => null);
  // The replies are fetched only for readers who see the discussion; a shielded reader gets
  // them when they choose to show it. (Moderators acted on it: its replies are out of reach.)
  const replies =
    discussion.shielded || discussion.moderation
      ? null
      : await apiServer<Page<Comment>>(`/discussions/${discussion.id}/comments?limit=20`).catch(
          () => ({ items: [], nextCursor: null }) satisfies Page<Comment>,
        );

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <DiscussionView
        discussion={discussion}
        replies={replies}
        viewer={viewer ? { id: viewer.id, username: viewer.username } : null}
      />
    </div>
  );
}
