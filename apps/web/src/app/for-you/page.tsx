import {
  STATS_CATEGORIES,
  type HiddenPicks,
  type Recommendations,
  type StatsCategory,
} from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { single } from '@/components/media/media-route';
import { ForYou } from '@/components/recommendations/for-you';
import { HiddenPicksPanel } from '@/components/recommendations/hidden-picks';
import { FilterChips } from '@/components/tracking/filter-chips';
import { ButtonLink } from '@/components/ui/button';
import { apiServer } from '@/lib/api/server';
import { moodsHref } from '@/lib/moods';
import { PICK_KINDS, forYouHref, notReadyMessage, picksSummary } from '@/lib/recommendations';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = {
  title: 'For you',
  description: 'Films, series, anime and albums picked for you, with the reasons.',
  robots: { index: false },
};

export default async function ForYouPage({ searchParams }: PageProps<'/for-you'>) {
  const params = await searchParams;
  const raw = single(params.kind);
  const kind = (STATS_CATEGORIES as readonly string[]).includes(raw ?? '')
    ? (raw as StatsCategory)
    : undefined;
  const viewer = await requireViewer(forYouHref(kind));
  const [recommendations, hidden] = await Promise.all([
    apiServer<Recommendations>(`/me/recommendations?limit=24${kind ? `&kind=${kind}` : ''}`),
    apiServer<HiddenPicks>('/me/recommendations/hidden?limit=1'),
  ]);

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <p className="text-sm text-muted">@{viewer.username}</p>
      <h1 className="mt-1 font-display text-4xl leading-tight sm:text-5xl">For you</h1>
      <p className="mt-2 max-w-2xl text-muted">
        {recommendations.ready
          ? `${picksSummary(recommendations.personal)}, chosen from what you watch and listen to, how you rate it, what people with your taste and the people you follow love, and what is related to what you loved. `
          : 'Picks come from what you watch and rate. '}
        Not in the mood for any of it?{' '}
        <Link href={moodsHref()} className="font-medium text-fg underline underline-offset-4">
          Start from a mood
        </Link>
        .
      </p>

      <div className="mt-8">
        <FilterChips
          scrollable
          label="Kind"
          chips={PICK_KINDS.map(({ value, label }) => ({
            label,
            href: forYouHref(value),
            active: value === kind,
          }))}
        />
      </div>

      {!recommendations.ready ? (
        <div className="mt-8 rounded-2xl px-6 py-10 text-center ring-1 ring-inset ring-line">
          <p className="font-display text-2xl">A few more titles first</p>
          <p className="mx-auto mt-2 max-w-md text-muted">
            {notReadyMessage(recommendations.titles, recommendations.need)}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <ButtonLink href="/explore">Find something</ButtonLink>
            <ButtonLink href={moodsHref()} variant="secondary">
              Pick a mood
            </ButtonLink>
          </div>
        </div>
      ) : null}

      <ForYou key={kind ?? 'all'} initial={recommendations} />

      <HiddenPicksPanel total={hidden.total} />

      <p className="mt-10 max-w-2xl text-xs leading-relaxed text-subtle">
        Your picks are worked out when you open this page and kept for a few hours, or until your
        taste changes. They never include what you have watched, rated, queued or hidden. Other
        people count only if they share their diary and ratings with you, so anyone who keeps them
        private is never part of why something is picked, and never named. Change what you share in
        your{' '}
        <Link href="/settings/privacy" className="underline underline-offset-4">
          privacy settings
        </Link>
        .
      </p>
    </div>
  );
}
