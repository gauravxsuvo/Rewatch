import type { MoodList } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { single } from '@/components/media/media-route';
import { FilterChips } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import {
  MOODS_KINDS,
  appliesToLine,
  isMoodsKind,
  moodColours,
  moodHref,
  moodsHref,
} from '@/lib/moods';
import { getViewer } from '@/lib/session';

export const metadata: Metadata = {
  title: 'Moods',
  description:
    'Find something to watch or listen to by how you want to feel: cozy, tense, mind-bending, heartbreaking and more.',
};

export default async function MoodsPage({ searchParams }: PageProps<'/moods'>) {
  const params = await searchParams;
  const rawKind = single(params.kind);
  const kind = isMoodsKind(rawKind) ? rawKind : undefined;
  const [moods, viewer] = await Promise.all([
    apiServer<MoodList>(`/moods${kind ? `?kind=${kind}` : ''}`),
    getViewer().catch(() => null),
  ]);

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <h1 className="font-display text-4xl sm:text-5xl">How do you want to feel?</h1>
      <p className="mt-3 max-w-2xl text-muted">
        Pick a mood and see films, series, anime and albums that fit it, the best fit first. A work
        gets its moods from its genres, then from what people who have seen it say.
        {viewer ? (
          <>
            {' '}
            Looking for something chosen for you?{' '}
            <Link href="/for-you" className="font-medium text-fg underline underline-offset-4">
              For you
            </Link>
            .
          </>
        ) : null}
      </p>
      <div className="mt-8">
        <FilterChips
          scrollable
          label="Kind"
          chips={MOODS_KINDS.map(({ value, label }) => ({
            label,
            href: moodsHref(value),
            active: value === kind,
          }))}
        />
      </div>

      <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {moods.items.map((mood) => (
          <li key={mood.slug}>
            <Link
              href={moodHref(mood.slug, { kind })}
              style={moodColours(mood.slug)}
              className="group flex h-full min-h-32 flex-col justify-between rounded-2xl bg-(--mood-wash) p-5 ring-1 ring-inset ring-(--mood-edge) transition-transform duration-200 hover:-translate-y-0.5"
            >
              <div>
                <p className="font-display text-2xl text-(--mood-ink) dark:brightness-125">
                  {mood.name}
                </p>
                <p className="mt-1 text-sm text-muted">{mood.tagline}</p>
              </div>
              <p className="mt-5 text-xs text-subtle">
                {mood.works > 0
                  ? `${mood.works.toLocaleString('en')} ${mood.works === 1 ? 'work' : 'works'}`
                  : 'Nothing here yet'}
                {' · '}
                {appliesToLine(mood.appliesTo)}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
