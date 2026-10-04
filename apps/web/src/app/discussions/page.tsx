import {
  DISCUSSION_HUB_KINDS,
  DISCUSSION_SORTS,
  type DiscussionHubKind,
  type DiscussionSort,
  type DiscussionSummary,
  type Page,
} from '@rewatch/contracts';
import type { Metadata } from 'next';
import { DiscussionList } from '@/components/discussions/discussion-list';
import { single } from '@/components/media/media-route';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { HUB_KIND_LABEL, isHubKind, isSort, SORT_HINT, SORT_LABEL } from '@/lib/discussions';

export const metadata: Metadata = {
  title: 'Community',
  description:
    'What people are talking about: discussions about films, series, albums and the people who make them.',
};

export default async function CommunityPage({ searchParams }: PageProps<'/discussions'>) {
  const params = await searchParams;
  const rawSort = single(params.sort);
  const rawKind = single(params.kind);
  const sort = isSort(rawSort) ? rawSort : 'active';
  const kind = isHubKind(rawKind) ? rawKind : undefined;

  const initial = await apiServer<Page<DiscussionSummary>>(
    hrefWith('/discussions', { sort, kind, limit: 15 }),
  );
  const link = (order: DiscussionSort, about: DiscussionHubKind | undefined) =>
    hrefWith('/discussions', { sort: order === 'active' ? undefined : order, kind: about });

  return (
    <div className="mx-auto w-full max-w-4xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <h1 className="font-display text-4xl sm:text-5xl">Community</h1>
      <p className="mt-3 max-w-2xl text-muted">
        What people are talking about. Start a discussion from the page of any film, series, album
        or person.
      </p>
      <div className="mt-8 flex flex-col gap-3">
        <FilterChips
          scrollable
          label="About"
          chips={[undefined, ...DISCUSSION_HUB_KINDS].map((value) => ({
            label: HUB_KIND_LABEL[value ?? 'all'],
            href: link(sort, value),
            active: value === kind,
          }))}
        />
        <FilterChips
          label="Order"
          chips={DISCUSSION_SORTS.map((value) => ({
            label: `${SORT_LABEL[value]} · ${SORT_HINT[value].toLowerCase()}`,
            href: link(value, kind),
            active: value === sort,
          }))}
        />
      </div>
      <div className="mt-6">
        <DiscussionList
          key={`${sort}:${kind ?? ''}`}
          source={{ type: 'hub', kind: kind ?? null }}
          initial={initial}
          initialSort={sort}
          showTabs={false}
          showAbout
          empty="Nothing here yet. Be the first to start a discussion."
        />
      </div>
    </div>
  );
}
