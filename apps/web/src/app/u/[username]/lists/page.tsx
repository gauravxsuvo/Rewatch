import { LIST_SORTS, type List, type ListSort, type Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { profileMetadata } from '@/lib/og-meta';
import Link from 'next/link';
import { ListGrid } from '@/components/lists/list-grid';
import { NewListButton } from '@/components/lists/new-list-button';
import { single } from '@/components/media/media-route';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { hrefWith } from '@/components/tracking/filter-chips';
import { ChoiceFilter, FilterRow } from '@/components/ui/choice-filter';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { profileHref } from '@/lib/media';
import { getProfile } from '@/lib/profiles';

const PAGE_SIZE = 24;

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/lists'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return profileMetadata(profile, `Lists by @${profile.username}`);
}

export default async function ListsPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/lists'>) {
  const { username } = await params;
  const query = await searchParams;
  const profile = await getProfile(username);
  const sortParam = single(query.sort);
  const sort: ListSort = LIST_SORTS.find((value) => value === sortParam) ?? 'recent';

  const initial = await orNotFound(
    apiServer<Page<List>>(`/users/${profile.username}/lists?sort=${sort}&limit=${PAGE_SIZE}`),
  );
  const self = profile.relationship?.isSelf ?? false;
  const base = profileHref(profile.username, 'lists');

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Lists" active="lists" />

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
        <FilterRow>
          <ChoiceFilter
            label="Order"
            anyLabel="Newest"
            choices={[
              { label: 'Newest', href: base, active: sort === 'recent' },
              {
                label: 'Most liked',
                href: hrefWith(base, { sort: 'popular' }),
                active: sort === 'popular',
              },
            ]}
          />
        </FilterRow>
        {self ? (
          <div className="flex items-center gap-4">
            <Link href="/lists/saved" className="text-sm font-medium text-muted hover:text-fg">
              Saved lists
            </Link>
            <NewListButton />
          </div>
        ) : null}
      </div>

      <div className="mt-8">
        <ListGrid
          initial={initial}
          source={{ of: 'user', username: profile.username, sort }}
          showOwner={false}
          showVisibility={self}
          empty={
            self
              ? 'You have not made a list yet. A list can gather anything: films, series, albums, even people.'
              : 'No lists to show.'
          }
        />
      </div>
    </div>
  );
}
