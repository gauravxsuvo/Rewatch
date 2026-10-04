import { MOODS, moodBySlug, type MoodPage } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { single } from '@/components/media/media-route';
import { MoodWorks } from '@/components/moods/mood-works';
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

export async function generateMetadata({ params }: PageProps<'/moods/[slug]'>): Promise<Metadata> {
  const mood = moodBySlug((await params).slug);
  if (!mood) return { title: 'Mood not found' };
  return {
    title: `${mood.name} films, series and albums`,
    description: `${mood.tagline}. Works that fit the mood ${mood.name.toLowerCase()}, the best fit first.`,
  };
}

export default async function MoodPageRoute({ params, searchParams }: PageProps<'/moods/[slug]'>) {
  const { slug } = await params;
  const mood = moodBySlug(slug);
  if (!mood) notFound();
  const query = await searchParams;
  const rawKind = single(query.kind);
  const kind = isMoodsKind(rawKind) ? rawKind : undefined;
  const showSeen = single(query.seen) === 'show';
  const viewer = await getViewer().catch(() => null);

  const page = await apiServer<MoodPage>(
    `/moods/${mood.slug}?${new URLSearchParams({
      limit: '24',
      ...(kind ? { kind } : {}),
      ...(showSeen ? { seen: 'show' } : {}),
    })}`,
  );

  return (
    <div
      className="mx-auto w-full max-w-6xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14"
      style={moodColours(mood.slug)}
    >
      <nav aria-label="Breadcrumb" className="text-sm text-subtle">
        <Link href={moodsHref(kind)} className="hover:text-fg">
          Moods
        </Link>
        <span aria-hidden> / </span>
        <span className="text-muted">{mood.name}</span>
      </nav>
      <header className="mt-4 rounded-3xl bg-(--mood-wash) px-6 py-8 ring-1 ring-inset ring-(--mood-edge) sm:px-10 sm:py-12">
        <h1 className="font-display text-4xl text-(--mood-ink) sm:text-5xl dark:brightness-125">
          {mood.name}
        </h1>
        <p className="mt-2 text-lg text-muted">{mood.tagline}</p>
        <p className="mt-4 text-sm text-subtle">
          For {appliesToLine(mood.appliesTo)}. A work fits from its genres at first, and more as
          people who have seen it say how it feels.
        </p>
      </header>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
        <FilterChips
          scrollable
          label="Kind"
          chips={MOODS_KINDS.map(({ value, label }) => ({
            label,
            href: moodHref(mood.slug, { kind: value, seen: showSeen ? 'show' : undefined }),
            active: value === kind,
          }))}
        />
        {viewer ? (
          <Link
            href={moodHref(mood.slug, { kind, seen: showSeen ? undefined : 'show' })}
            className="text-sm font-medium text-muted underline-offset-4 hover:text-fg hover:underline"
          >
            {showSeen ? 'Hide what I have seen' : 'Show what I have seen too'}
          </Link>
        ) : null}
      </div>

      <MoodWorks
        key={`${mood.slug}-${kind ?? 'all'}-${showSeen}`}
        slug={mood.slug}
        kind={kind}
        showSeen={showSeen}
        initial={page}
      />

      <section aria-labelledby="other-moods" className="mt-16 border-t border-line pt-8">
        <h2 id="other-moods" className="font-display text-2xl">
          Other moods
        </h2>
        <ul className="mt-4 flex flex-wrap gap-2">
          {MOODS.filter((other) => other.slug !== mood.slug).map((other) => (
            <li key={other.slug}>
              <Link
                href={moodHref(other.slug, { kind })}
                style={moodColours(other.slug)}
                className="inline-flex h-8 items-center rounded-full bg-(--mood-wash) px-3.5 text-sm font-medium ring-1 ring-inset ring-(--mood-edge) transition-opacity hover:opacity-80"
              >
                {other.name}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
