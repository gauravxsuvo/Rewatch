import type { MediaSummary, Page } from '@rewatch/contracts';
import Link from 'next/link';
import { HomeFeed } from '@/components/activity/home-feed';
import { MediaCard } from '@/components/media/media-card';
import { ButtonLink } from '@/components/ui/button';
import { parseFilters } from '@/lib/activity';
import { apiServer } from '@/lib/api/server';
import { getViewer } from '@/lib/session';
import { NextArrow } from '@/components/ui/icons';

const LOOP = [
  {
    title: 'Discover',
    body: 'Films, series, anime and music in one place, connected by the people who make them and the people who love them.',
  },
  {
    title: 'Track',
    body: 'A diary for everything you watch and listen to. Rate it, review it, mark the episode you stopped on.',
  },
  {
    title: 'Taste',
    body: 'Your ratings become a portrait: the genres, directors, artists and decades that make you, you.',
  },
  {
    title: 'People',
    body: 'Find people whose taste overlaps yours, and let them lead you somewhere you would never have looked.',
  },
] as const;

const MEDIA = [
  { name: 'Films', detail: 'Log every watch and rewatch' },
  { name: 'Series', detail: 'Seasons, episodes, progress' },
  { name: 'Anime', detail: 'Every cour and every film' },
  { name: 'Music', detail: 'Artists, albums and songs' },
] as const;

export default async function HomePage({ searchParams }: PageProps<'/'>) {
  const [viewer, latest] = await Promise.all([
    getViewer().catch(() => null),
    // The landing page renders without the catalog if the API is unavailable.
    apiServer<Page<MediaSummary>>('/media?limit=12').catch(() => null),
  ]);
  // Signed in, the home page is the feed; the landing page below is for visitors.
  if (viewer) return <HomeFeed viewer={viewer} filters={parseFilters(await searchParams)} />;
  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pb-20 pt-16 sm:px-8 sm:pt-28">
        <p className="text-sm font-medium tracking-wide text-muted">
          Films · Series · Anime · Music
        </p>
        <h1 className="mt-5 max-w-4xl font-display text-display font-normal">
          This is where you keep your <em className="text-accent">taste.</em>
        </h1>
        <p className="mt-7 max-w-xl text-lg leading-relaxed text-muted">
          Rewatch is a home for everything you watch and listen to, and a way to find the people who
          love it as much as you do.
        </p>
        <div className="mt-10 flex flex-wrap gap-3">
          {viewer ? (
            <ButtonLink href="/settings/account" size="lg" variant="secondary">
              Your account
            </ButtonLink>
          ) : (
            <>
              <ButtonLink href="/signup" size="lg">
                Create your account
              </ButtonLink>
              <ButtonLink href="/login" size="lg" variant="secondary">
                Log in
              </ButtonLink>
            </>
          )}
        </div>
      </section>

      {latest && latest.items.length > 0 ? (
        <section aria-labelledby="catalog-heading" className="border-t border-line">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-20">
            <div className="flex items-baseline justify-between gap-4">
              <h2 id="catalog-heading" className="text-sm font-medium tracking-wide text-muted">
                In the catalog
              </h2>
              <Link href="/browse" className="text-sm font-medium text-muted hover:text-fg">
                Browse everything <NextArrow />
              </Link>
            </div>
            <div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-5 md:grid-cols-4 lg:grid-cols-6">
              {latest.items.map((item) => (
                <MediaCard key={item.id} media={item} uniform />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="loop-heading" className="border-t border-line">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
          <h2 id="loop-heading" className="text-sm font-medium tracking-wide text-muted">
            How it works
          </h2>
          <ol className="mt-10 grid gap-x-10 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
            {LOOP.map((step, index) => (
              <li key={step.title}>
                <span className="font-display text-5xl italic text-subtle" aria-hidden>
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h3 className="mt-4 font-display text-2xl">{step.title}</h3>
                <p className="mt-2 leading-relaxed text-muted">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="media-heading" className="border-t border-line">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
          <h2 id="media-heading" className="max-w-2xl font-display text-3xl sm:text-4xl">
            One diary for everything you watch and listen to.
          </h2>
          <ul className="mt-10 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line lg:grid-cols-4">
            {MEDIA.map((item) => (
              <li key={item.name} className="bg-surface p-6 sm:p-8">
                <p className="font-display text-2xl">{item.name}</p>
                <p className="mt-1 text-sm text-muted">{item.detail}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}
