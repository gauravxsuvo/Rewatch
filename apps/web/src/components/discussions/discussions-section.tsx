import type { DiscussionSummary, Page } from '@rewatch/contracts';
import { apiServer } from '@/lib/api/server';
import { DiscussionList } from './discussion-list';
import type { Starting } from './discussion-editor';
import { StartDiscussion } from './start-discussion';

/**
 * The conversations about a work or a person, on its own page: the most active first, with the
 * order to change and a way to start one. A failing section must not take the page down.
 */
export async function DiscussionsSection({
  about,
  slug,
  signedIn,
}: {
  about: Starting;
  /** A person's address, for the list of their discussions. */
  slug?: string;
  signedIn: boolean;
}) {
  const source =
    about.kind === 'media'
      ? ({ type: 'media', mediaId: about.mediaId } as const)
      : ({ type: 'person', slug: slug ?? '' } as const);
  const url =
    source.type === 'media'
      ? `/media/${source.mediaId}/discussions?sort=active&limit=15`
      : `/people/${encodeURIComponent(source.slug)}/discussions?sort=active&limit=15`;
  let initial: Page<DiscussionSummary>;
  try {
    initial = await apiServer<Page<DiscussionSummary>>(url);
  } catch {
    return null;
  }
  return (
    <section
      id="discussions"
      aria-labelledby="discussions-heading"
      className="scroll-mt-24 border-t border-line py-10 sm:py-12"
    >
      <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="discussions-heading" className="font-display text-2xl sm:text-3xl">
          Discussions
        </h2>
        <StartDiscussion about={about} signedIn={signedIn} />
      </div>
      <DiscussionList
        source={source}
        initial={initial}
        showTabs
        showAbout={false}
        empty={
          about.kind === 'media'
            ? 'Nobody has started a discussion about this yet.'
            : 'Nobody has started a discussion about them yet.'
        }
      />
    </section>
  );
}
