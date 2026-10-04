import { MEDIA_KINDS, type DiaryEntry, type MediaKind, type Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { single } from '@/components/media/media-route';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { DiaryList } from '@/components/tracking/diary-list';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { KIND_LABEL, profileHref } from '@/lib/media';
import { getProfile } from '@/lib/profiles';
import { yearsBack } from '@/lib/tracking';
import { NextArrow } from '@/components/ui/icons';

const KINDS: MediaKind[] = ['film', 'series', 'episode', 'album', 'track'];
const PAGE_SIZE = 50;

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/diary'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return { title: `Diary of @${profile.username}` };
}

export default async function DiaryPage({
  params,
  searchParams,
}: PageProps<'/u/[username]/diary'>) {
  const { username } = await params;
  const query = await searchParams;
  const profile = await getProfile(username);

  const kindParam = single(query.kind);
  const kind = MEDIA_KINDS.find((value) => value === kindParam);
  const yearParam = Number(single(query.year));
  const year =
    Number.isInteger(yearParam) && yearParam >= 1900 && yearParam <= 2200 ? yearParam : undefined;
  const cursor = single(query.cursor);

  const api = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (kind) api.set('kind', kind);
  if (year) api.set('year', String(year));
  if (cursor) api.set('cursor', cursor);
  const page = await orNotFound(
    apiServer<Page<DiaryEntry>>(`/users/${profile.username}/diary?${api}`),
  );

  const self = profile.relationship?.isSelf ?? false;
  const base = profileHref(profile.username, 'diary');
  const joined = Number(profile.joinedAt.slice(0, 4));
  const years = yearsBack(Math.min(joined, year ?? joined));

  return (
    <div className="mx-auto w-full max-w-4xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Diary" active="diary" />

      <div className="mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <FilterChips
          label="Filter by type"
          chips={[
            { label: 'Everything', href: hrefWith(base, { year }), active: !kind },
            ...KINDS.map((value) => ({
              label: value === 'series' ? 'Series' : `${KIND_LABEL[value]}s`,
              href: hrefWith(base, { kind: value, year }),
              active: kind === value,
            })),
          ]}
        />
        <form method="get" action={base} className="flex items-center gap-2">
          {kind ? <input type="hidden" name="kind" value={kind} /> : null}
          <label htmlFor="diary-year" className="sr-only">
            Year
          </label>
          <select
            id="diary-year"
            name="year"
            defaultValue={year ?? ''}
            className="h-8 rounded-full bg-surface px-3 text-sm ring-1 ring-inset ring-line hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <option value="">All years</option>
            {years.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="h-8 rounded-full px-3 text-sm font-medium text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong"
          >
            Show
          </button>
        </form>
      </div>

      <div className="mt-8">
        <DiaryList
          entries={page.items}
          self={self}
          username={profile.username}
          empty={
            self
              ? 'Nothing logged yet. Open any film, series or album and press “Log…” (or L).'
              : 'No entries to show.'
          }
        />
        {page.nextCursor ? (
          <Link
            href={hrefWith(base, { kind, year, cursor: page.nextCursor })}
            className="mt-10 inline-block text-sm font-medium text-muted hover:text-fg"
          >
            Older entries <NextArrow />
          </Link>
        ) : null}
      </div>
    </div>
  );
}
