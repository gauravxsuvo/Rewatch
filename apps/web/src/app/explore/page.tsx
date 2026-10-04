import { EXPLORE_KINDS, type ExploreKind } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { Shelves } from '@/components/discovery/shelves';
import { single } from '@/components/media/media-route';
import { FilterChips } from '@/components/tracking/filter-chips';
import { EXPLORE_KIND_LABEL } from '@/lib/discovery';
import { getViewer } from '@/lib/session';

export const metadata: Metadata = {
  title: 'Explore',
  description: 'What is trending, new, acclaimed and worth finding on Rewatch.',
};

export default async function ExplorePage({ searchParams }: PageProps<'/explore'>) {
  const params = await searchParams;
  const rawKind = single(params.kind);
  const kind = (EXPLORE_KINDS as readonly string[]).includes(rawKind ?? '')
    ? (rawKind as ExploreKind)
    : undefined;
  const viewer = await getViewer().catch(() => null);

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <h1 className="font-display text-4xl sm:text-5xl">Explore</h1>
      <p className="mt-3 text-muted">
        What people are watching and listening to, and what is worth finding.
      </p>
      <div className="mt-8">
        <FilterChips
          scrollable
          label="Kind"
          chips={[undefined, ...EXPLORE_KINDS].map((value) => ({
            label: EXPLORE_KIND_LABEL[value ?? 'all'],
            href: value ? `/explore?kind=${value}` : '/explore',
            active: value === kind,
          }))}
        />
      </div>
      <Shelves kind={kind} signedIn={viewer !== null} />
    </div>
  );
}
