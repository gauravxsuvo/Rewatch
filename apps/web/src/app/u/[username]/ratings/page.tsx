import { MEDIA_KINDS, type MediaKind, type Page, type RatedItem } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { profileMetadata } from '@/lib/og-meta';
import Link from 'next/link';
import { single } from '@/components/media/media-route';
import { MediaCard, MediaGrid } from '@/components/media/media-card';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { hrefWith } from '@/components/tracking/filter-chips';
import { ChoiceFilter, FilterRow } from '@/components/ui/choice-filter';
import { Stars } from '@/components/tracking/stars';
import { HeartIcon, NextArrow } from '@/components/ui/icons';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { KIND_LABEL, profileHref } from '@/lib/media';
import { getProfile } from '@/lib/profiles';

const KINDS: MediaKind[] = ['film', 'series', 'season', 'episode', 'album', 'track'];
const PAGE_SIZE = 48;

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/ratings'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return profileMetadata(profile, `Ratings by @${profile.username}`);
}

export default async function RatingsPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/ratings'>) {
  const { username } = await params;
  const query = await searchParams;
  const profile = await getProfile(username);

  const kind = MEDIA_KINDS.find((value) => value === single(query.kind));
  const sort = single(query.sort) === 'highest' ? 'highest' : 'recent';
  const cursor = single(query.cursor);

  const api = new URLSearchParams({ limit: String(PAGE_SIZE), sort });
  if (kind) api.set('kind', kind);
  if (cursor) api.set('cursor', cursor);
  const page = await orNotFound(
    apiServer<Page<RatedItem>>(`/users/${profile.username}/ratings?${api}`),
  );

  const self = profile.relationship?.isSelf ?? false;
  const base = profileHref(profile.username, 'ratings');
  const sortParam = sort === 'highest' ? 'highest' : undefined;

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Ratings" active="ratings" />

      <div className="mt-8">
        <FilterRow clearHref={kind || sortParam ? base : undefined}>
          <ChoiceFilter
            label="Type"
            choices={[
              { label: 'Everything', href: hrefWith(base, { sort: sortParam }), active: !kind },
              ...KINDS.map((value) => ({
                label: value === 'series' ? 'Series' : `${KIND_LABEL[value]}s`,
                href: hrefWith(base, { kind: value, sort: sortParam }),
                active: kind === value,
              })),
            ]}
          />
          <ChoiceFilter
            label="Sort"
            anyLabel="Recent"
            choices={[
              { label: 'Recent', href: hrefWith(base, { kind }), active: sort === 'recent' },
              {
                label: 'Highest',
                href: hrefWith(base, { kind, sort: 'highest' }),
                active: sort === 'highest',
              },
            ]}
          />
        </FilterRow>
      </div>

      <div className="mt-10">
        {page.items.length === 0 ? (
          <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
            {self
              ? 'You have not rated anything yet. Rate a film, series or album on its page.'
              : 'No ratings to show.'}
          </p>
        ) : (
          <MediaGrid>
            {page.items.map((item) => (
              <div key={item.media.id} className="min-w-0">
                <MediaCard media={item.media} uniform />
                <p className="mt-1.5 flex items-center gap-2">
                  <Stars rating={item.rating} className="text-sm" />
                  {item.liked ? (
                    <span className="text-accent" title="Liked">
                      <HeartIcon filled className="size-3.5" />
                      <span className="sr-only">Liked</span>
                    </span>
                  ) : null}
                </p>
              </div>
            ))}
          </MediaGrid>
        )}
        {page.nextCursor ? (
          <Link
            href={hrefWith(base, { kind, sort: sortParam, cursor: page.nextCursor })}
            className="mt-10 inline-block text-sm font-medium text-muted hover:text-fg"
          >
            More <NextArrow />
          </Link>
        ) : null}
      </div>
    </div>
  );
}
