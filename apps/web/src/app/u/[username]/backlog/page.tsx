import { BACKLOG_KINDS, BACKLOG_SORTS, type BacklogItem, type Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { single } from '@/components/media/media-route';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { BacklogList } from '@/components/tracking/backlog-list';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { KIND_LABEL, profileHref } from '@/lib/media';
import { getProfile } from '@/lib/profiles';

const PAGE_SIZE = 50;

const SORT_LABEL: Record<(typeof BACKLOG_SORTS)[number], string> = {
  position: 'My order',
  added: 'Recently added',
  release: 'Release date',
  popularity: 'Most watched',
};

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/backlog'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return { title: `Backlog of @${profile.username}` };
}

export default async function BacklogPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/backlog'>) {
  const { username } = await params;
  const query = await searchParams;
  const profile = await getProfile(username);

  const kind = BACKLOG_KINDS.find((value) => value === single(query.kind));
  const sort = BACKLOG_SORTS.find((value) => value === single(query.sort)) ?? 'position';

  const api = new URLSearchParams({ sort });
  if (kind) api.set('kind', kind);
  const page = await orNotFound(
    apiServer<Page<BacklogItem>>(`/users/${profile.username}/backlog?${api}&limit=${PAGE_SIZE}`),
  );

  const self = profile.relationship?.isSelf ?? false;
  const base = profileHref(profile.username, 'backlog');
  const sortParam = sort === 'position' ? undefined : sort;

  return (
    <div className="mx-auto w-full max-w-4xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Backlog" active="backlog" />

      <div className="mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <FilterChips
          label="Filter by type"
          chips={[
            { label: 'Everything', href: hrefWith(base, { sort: sortParam }), active: !kind },
            ...BACKLOG_KINDS.map((value) => ({
              label: value === 'series' ? 'Series' : `${KIND_LABEL[value]}s`,
              href: hrefWith(base, { kind: value, sort: sortParam }),
              active: kind === value,
            })),
          ]}
        />
        <FilterChips
          label="Sort"
          chips={BACKLOG_SORTS.map((value) => ({
            label: SORT_LABEL[value],
            href: hrefWith(base, { kind, sort: value === 'position' ? undefined : value }),
            active: sort === value,
          }))}
        />
      </div>

      <div className="mt-8">
        <BacklogList
          // A different filter or order is a different list.
          key={`${kind ?? 'all'}-${sort}`}
          username={profile.username}
          initial={page.items}
          nextCursor={page.nextCursor}
          self={self}
          reorderable={sort === 'position'}
          listQuery={api.toString()}
        />
      </div>
    </div>
  );
}
