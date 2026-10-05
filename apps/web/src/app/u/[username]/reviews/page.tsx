import { MEDIA_KINDS, type MediaKind, type Page, type Review } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { profileMetadata } from '@/lib/og-meta';
import Link from 'next/link';
import { single } from '@/components/media/media-route';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { ReviewCard } from '@/components/reviews/review-card';
import { hrefWith } from '@/components/tracking/filter-chips';
import { ChoiceFilter, FilterRow } from '@/components/ui/choice-filter';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { KIND_LABEL, profileHref } from '@/lib/media';
import { getProfile } from '@/lib/profiles';
import { getViewer } from '@/lib/session';
import { NextArrow } from '@/components/ui/icons';

const KINDS: MediaKind[] = ['film', 'series', 'album'];
const PAGE_SIZE = 20;

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/reviews'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return profileMetadata(profile, `Reviews by @${profile.username}`);
}

export default async function ReviewsPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/reviews'>) {
  const { username } = await params;
  const query = await searchParams;
  const profile = await getProfile(username);
  const viewer = await getViewer().catch(() => null);

  const kindParam = single(query.kind);
  const kind = MEDIA_KINDS.find((value) => value === kindParam);
  const cursor = single(query.cursor);

  const api = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (kind) api.set('kind', kind);
  if (cursor) api.set('cursor', cursor);
  const page = await orNotFound(
    apiServer<Page<Review>>(`/users/${profile.username}/reviews?${api}`),
  );

  const self = profile.relationship?.isSelf ?? false;
  const base = profileHref(profile.username, 'reviews');

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Reviews" active="reviews" />

      <div className="mt-8">
        <FilterRow clearHref={kind ? base : undefined}>
          <ChoiceFilter
            label="Type"
            choices={[
              { label: 'Everything', href: base, active: !kind },
              ...KINDS.map((value) => ({
                label: value === 'series' ? 'Series' : `${KIND_LABEL[value]}s`,
                href: hrefWith(base, { kind: value }),
                active: kind === value,
              })),
            ]}
          />
        </FilterRow>
      </div>

      <div className="mt-8 space-y-5">
        {page.items.length > 0 ? (
          page.items.map((review) => (
            <ReviewCard
              key={review.id}
              review={review}
              viewerId={viewer?.id ?? null}
              context="profile"
            />
          ))
        ) : (
          <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
            {self
              ? 'You have not written a review yet. Open any film, series or album and choose “Write a review”.'
              : 'No reviews to show.'}
          </p>
        )}
      </div>
      {page.nextCursor ? (
        <Link
          href={hrefWith(base, { kind, cursor: page.nextCursor })}
          className="mt-10 inline-block text-sm font-medium text-muted hover:text-fg"
        >
          Older reviews <NextArrow />
        </Link>
      ) : null}
    </div>
  );
}
