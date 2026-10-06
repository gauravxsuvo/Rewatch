import type { CreditGroups, MediaDetail, MediaSummary, WorkMoods } from '@rewatch/contracts';
import Link from 'next/link';
import { Fragment, Suspense, type ReactNode } from 'react';
import { apiServer } from '@/lib/api/server';
import { getChildren, getRelated } from '@/lib/catalog';
import { formatDate } from '@/lib/format';
import {
  countryName,
  formatDuration,
  formatRuntime,
  KIND_LABEL,
  languageName,
  mediaHref,
  personHref,
  profileHref,
  relationLabel,
  ROLE_LABEL,
  outboundLinks,
} from '@/lib/media';
import { EpisodeList } from '@/components/tracking/episode-list';
import { SeasonGrid } from '@/components/tracking/season-grid';
import { ListsSection } from '@/components/lists/lists-section';
import { WorkMoodsPanel } from '@/components/moods/work-moods';
import { DiscussionsSection } from '@/components/discussions/discussions-section';
import { ReviewsSection } from '@/components/reviews/reviews-section';
import { StatsSummary } from '@/components/tracking/stats-summary';
import { TrackerPanel } from '@/components/tracking/tracker-panel';
import { Artwork, Portrait } from './artwork';
import { AvailabilitySection } from './availability';
import { ExplicitBadge, ExplicitMark, RatingBadge } from './badges';
import { MediaCard, MediaGrid } from './media-card';
import { NextArrow } from '@/components/ui/icons';

const HEADLINE_ROLES = ['artist', 'creator', 'director'] as const;

function yearRange(media: MediaDetail): string | null {
  if (!media.releaseYear) return null;
  if (media.kind !== 'series') return String(media.releaseYear);
  const end = media.endDate ? Number(media.endDate.slice(0, 4)) : null;
  if (media.status === 'airing' || media.status === 'announced') return `${media.releaseYear}–`;
  return end && end !== media.releaseYear
    ? `${media.releaseYear}–${end}`
    : String(media.releaseYear);
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** Short facts under the title, by kind. */
function facts(media: MediaDetail): string[] {
  const list: Array<string | null> = [];
  switch (media.kind) {
    case 'film':
      list.push(formatRuntime(media.runtimeMinutes));
      break;
    case 'series': {
      const network = media.attributes.network;
      list.push(typeof network === 'string' ? network : null);
      list.push(media.childCount > 0 ? plural(media.childCount, 'season') : null);
      if (media.status === 'ended' || media.status === 'canceled') {
        list.push(media.status === 'ended' ? 'Ended' : 'Cancelled');
      }
      break;
    }
    case 'season':
      list.push(media.childCount > 0 ? plural(media.childCount, 'episode') : null);
      break;
    case 'episode':
      list.push(media.releaseDate ? formatDate(media.releaseDate) : null);
      list.push(formatRuntime(media.runtimeMinutes));
      break;
    case 'album': {
      const type = media.attributes.albumType;
      list.push(typeof type === 'string' && type !== 'Album' ? type : null);
      list.push(media.childCount > 0 ? plural(media.childCount, 'track') : null);
      break;
    }
    case 'track':
      list.push(formatDuration(media.durationMs));
      break;
  }
  if (media.kind === 'film' || media.kind === 'series') {
    list.push(media.countries.map(countryName).join(', ') || null);
    list.push(languageName(media.originalLanguage));
  } else if (media.kind === 'album' || media.kind === 'track') {
    list.push(languageName(media.originalLanguage));
  }
  return list.filter((fact): fact is string => !!fact);
}

/** "Season 1 · Episode 4" / "Track 7" style kicker above the title. */
function kicker(media: MediaDetail): string {
  const year = yearRange(media);
  const label =
    media.kind === 'episode' && media.ancestors.length === 2
      ? `Season ${media.ancestors[1]!.position} · Episode ${media.position}`
      : media.kind === 'track'
        ? `Track ${media.position}`
        : media.genres.some((g) => g.slug === 'anime') && media.kind !== 'season'
          ? `Anime ${KIND_LABEL[media.kind].toLowerCase()}`
          : KIND_LABEL[media.kind];
  return [label, media.kind === 'episode' ? null : year].filter(Boolean).join(' · ');
}

function Section({
  title,
  id,
  children,
  aside,
}: {
  title: string;
  id: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-heading`} className="border-t border-line py-10 sm:py-12">
      <div className="mb-6 flex items-baseline justify-between gap-4">
        <h2 id={`${id}-heading`} className="font-display text-2xl sm:text-3xl">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function PersonLinks({ credits }: { credits: CreditGroups['groups'][number]['credits'] }) {
  return (
    <>
      {credits.map((credit, index) => (
        <Fragment key={credit.person.id}>
          {index > 0 ? (index === credits.length - 1 ? ' & ' : ', ') : null}
          <Link href={personHref(credit.person)} className="text-fg hover:text-accent">
            {credit.person.name}
          </Link>
        </Fragment>
      ))}
    </>
  );
}

function Breadcrumbs({ media }: { media: MediaDetail }) {
  if (media.ancestors.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className="mb-6 text-sm text-subtle">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {media.ancestors.map((ancestor) => (
          <li key={ancestor.id} className="flex items-center gap-2">
            <Link href={mediaHref(ancestor.address)} className="hover:text-fg">
              {ancestor.title}
            </Link>
            <span aria-hidden>/</span>
          </li>
        ))}
        <li aria-current="page" className="truncate text-muted">
          {media.kind === 'season' ? media.title : `${media.position}. ${media.title}`}
        </li>
      </ol>
    </nav>
  );
}

function SiblingNav({ media }: { media: MediaDetail }) {
  if (!media.previous && !media.next) return null;
  const noun = KIND_LABEL[media.kind].toLowerCase();
  const item = (sibling: MediaSummary, direction: 'Previous' | 'Next') => (
    <Link
      href={mediaHref(sibling.address)}
      className="group flex min-w-0 flex-col rounded-xl px-4 py-3 ring-1 ring-inset ring-line transition-colors hover:ring-line-strong"
    >
      <span className="text-xs font-medium uppercase tracking-wider text-subtle">
        {direction} {noun}
      </span>
      <span className="mt-1 truncate text-sm font-medium group-hover:text-accent">
        {media.kind === 'season' ? sibling.title : `${sibling.position}. ${sibling.title}`}
      </span>
    </Link>
  );
  return (
    <nav aria-label={`Other ${noun}s`} className="mt-10 grid gap-3 sm:grid-cols-2">
      {media.previous ? item(media.previous, 'Previous') : <span className="hidden sm:block" />}
      {media.next ? <div className="sm:text-right">{item(media.next, 'Next')}</div> : null}
    </nav>
  );
}

function Hero({ media, credits }: { media: MediaDetail; credits: CreditGroups }) {
  const headline = HEADLINE_ROLES.map((role) => credits.groups.find((g) => g.role === role)).find(
    (group) => group && group.credits.length > 0,
  );
  const factList = facts(media);
  return (
    <header className="grid gap-8 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-12">
      <Artwork
        seed={media.id}
        kind={media.kind}
        title={media.title}
        src={media.kind === 'episode' ? (media.backdropUrl ?? media.posterUrl) : media.posterUrl}
        byline={media.byline}
        caption={media.releaseYear ? String(media.releaseYear) : null}
        size="hero"
        sizes="(min-width: 768px) 256px, 70vw"
        priority
        className="w-full max-w-64 md:max-w-none"
      />
      <div className="min-w-0">
        <p className="text-sm font-medium tracking-wide text-muted">{kicker(media)}</p>
        <h1 className="mt-3 font-display text-4xl leading-[1.05] sm:text-5xl lg:text-6xl">
          {media.title}
        </h1>
        {media.originalTitle ? (
          <p className="mt-2 text-lg text-muted" lang={media.originalLanguage ?? undefined}>
            {media.originalTitle}
          </p>
        ) : null}
        {headline ? (
          <p className="mt-5 text-base text-muted">
            {headline.role === 'artist' ? 'by ' : `${ROLE_LABEL[headline.role]} `}
            <PersonLinks credits={headline.credits} />
          </p>
        ) : media.byline ? (
          <p className="mt-5 text-base text-muted">{media.byline}</p>
        ) : null}
        {factList.length > 0 ? (
          <p className="mt-4 flex flex-wrap gap-x-2 text-sm text-subtle">
            {factList.map((fact, index) => (
              <span key={fact} className="flex gap-x-2">
                {index > 0 ? <span aria-hidden>·</span> : null}
                {fact}
              </span>
            ))}
          </p>
        ) : null}
        {(media.contentRating && (media.kind === 'film' || media.kind === 'series')) ||
        media.explicit ? (
          <p className="mt-4 flex flex-wrap items-center gap-2">
            {media.contentRating && (media.kind === 'film' || media.kind === 'series') ? (
              <RatingBadge rating={media.contentRating} kind={media.kind} />
            ) : null}
            {media.explicit ? <ExplicitBadge /> : null}
          </p>
        ) : null}
        {media.genres.length > 0 ? (
          <ul aria-label="Genres" className="mt-5 flex flex-wrap gap-2">
            {media.genres.map((genre) => (
              <li key={genre.slug}>
                <Link
                  href={`/browse?genre=${genre.slug}`}
                  className={
                    genre.type === 'format'
                      ? 'inline-flex h-7 items-center rounded-full bg-fg px-3 text-xs font-medium text-bg hover:opacity-85'
                      : 'inline-flex h-7 items-center rounded-full px-3 text-xs font-medium text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong'
                  }
                >
                  {genre.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {media.tagline ? (
          <p className="mt-7 font-display text-xl italic text-muted">{media.tagline}</p>
        ) : null}
        {media.overview ? (
          <p className="mt-4 max-w-2xl whitespace-pre-line text-[15px] leading-relaxed">
            {media.overview}
          </p>
        ) : null}
        {outboundLinks(media.externalLinks).length > 0 ? (
          <p className="mt-7 flex flex-wrap gap-x-4 gap-y-1 text-sm text-subtle">
            {outboundLinks(media.externalLinks).map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-line-strong underline-offset-4 hover:text-fg"
              >
                {link.label}
              </a>
            ))}
          </p>
        ) : null}
      </div>
    </header>
  );
}

function Children({
  media,
  children,
  moreHref,
  signedIn,
}: {
  media: MediaDetail;
  children: MediaSummary[];
  moreHref: string | null;
  signedIn: boolean;
}) {
  if (children.length === 0) return null;
  const more = moreHref ? (
    <Link href={moreHref} className="text-sm font-medium text-muted hover:text-fg">
      More <NextArrow />
    </Link>
  ) : null;

  if (media.kind === 'series') {
    return (
      <Section id="seasons" title="Seasons" aside={more}>
        <SeasonGrid
          seriesId={media.id}
          seriesTitle={media.title}
          seasons={children}
          signedIn={signedIn}
        />
      </Section>
    );
  }

  if (media.kind === 'season') {
    return (
      <Section id="children" title="Episodes" aside={more}>
        <EpisodeList season={media} episodes={children} signedIn={signedIn} />
      </Section>
    );
  }

  const isTracks = media.kind === 'album';
  return (
    <Section id="children" title={isTracks ? 'Tracklist' : 'Episodes'} aside={more}>
      <ol className="divide-y divide-line rounded-xl ring-1 ring-line">
        {children.map((child) => (
          <li key={child.id}>
            <Link
              href={mediaHref(child.address)}
              className={`group flex gap-4 px-4 transition-colors hover:bg-surface-2 ${isTracks ? 'items-center py-2.5' : 'items-baseline py-3.5'}`}
            >
              <span className="w-7 shrink-0 text-right text-sm tabular-nums text-subtle">
                {child.position}
              </span>
              {isTracks ? (
                <Artwork
                  seed={child.id}
                  kind="track"
                  title={child.title}
                  src={child.posterUrl ?? media.posterUrl}
                  size="thumb"
                  sizes="44px"
                  className="size-11 shrink-0 self-center"
                />
              ) : null}
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium group-hover:text-accent">
                    {child.title}
                  </span>
                  {isTracks && child.explicit ? <ExplicitMark /> : null}
                </span>
                {isTracks && child.byline && child.byline !== media.byline ? (
                  <span className="block truncate text-sm text-subtle">{child.byline}</span>
                ) : null}
              </span>
              {!isTracks && child.releaseDate ? (
                <span className="hidden shrink-0 text-sm text-subtle sm:block">
                  {formatDate(child.releaseDate)}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Credits({ credits, media }: { credits: CreditGroups; media: MediaDetail }) {
  const cast = credits.groups.find((g) => g.role === 'cast');
  const crew = credits.groups.filter(
    (g) => g.role !== 'cast' && !(g.role === 'artist' && media.kind === 'album'),
  );
  if (!cast && crew.length === 0) return null;
  return (
    <Section id="credits" title="Cast & crew">
      {cast ? (
        <ul className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {cast.credits.map((credit) => (
            <li key={`${credit.person.id}-${credit.characterName ?? ''}`}>
              <Link href={personHref(credit.person)} className="group flex items-center gap-3">
                <Portrait
                  seed={credit.person.id}
                  name={credit.person.name}
                  src={credit.person.imageUrl}
                  size="sm"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium group-hover:text-accent">
                    {credit.person.name}
                  </span>
                  {credit.characterName ? (
                    <span className="block truncate text-sm text-subtle">
                      {credit.characterName}
                    </span>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {crew.length > 0 ? (
        <dl className={`grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3 ${cast ? 'mt-10' : ''}`}>
          {crew.map((group) => (
            <div key={group.role}>
              <dt className="text-xs font-medium uppercase tracking-wider text-subtle">
                {ROLE_LABEL[group.role]}
              </dt>
              <dd className="mt-1.5 text-sm leading-relaxed">
                <PersonLinks credits={group.credits} />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Section>
  );
}

/** How a film, series or album feels: its moods, and the chance to tag it for those who have seen it. */
async function MoodsSection({ mediaId }: { mediaId: string }) {
  const moods = await apiServer<WorkMoods>(`/media/${mediaId}/moods`).catch(() => null);
  if (!moods) return null;
  // Nothing to show and nothing the visitor could do about it.
  if (moods.items.length === 0 && !moods.canVote && moods.reason === 'signed_out') return null;
  return (
    <Section id="moods" title="How it feels">
      <WorkMoodsPanel mediaId={mediaId} initial={moods} />
    </Section>
  );
}

async function Related({ mediaId }: { mediaId: string }) {
  const related = await getRelated(mediaId);
  if (related.items.length === 0) return null;
  return (
    <Section id="related" title="Related">
      <MediaGrid>
        {related.items.map((relation) => (
          <div key={`${relation.type}-${relation.media.id}`} className="min-w-0">
            <p className="mb-2 text-xs font-medium uppercase tracking-wider text-subtle">
              {relationLabel(relation.type, relation.direction)}
            </p>
            <MediaCard media={relation.media} uniform />
          </div>
        ))}
      </MediaGrid>
    </Section>
  );
}

/** One page layout for every media kind; sections appear when they have content. */
async function ChildrenSection({
  media,
  cursor,
  signedIn,
}: {
  media: MediaDetail;
  cursor?: string;
  signedIn: boolean;
}) {
  const page = await getChildren(media.id, cursor);
  const href = mediaHref(media.address);
  return (
    <Children
      media={media}
      children={page.items}
      moreHref={page.nextCursor ? `${href}?cursor=${encodeURIComponent(page.nextCursor)}` : null}
      signedIn={signedIn}
    />
  );
}

function SectionSkeleton() {
  return (
    <div className="border-t border-line py-10 sm:py-12" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-40 animate-pulse rounded-md bg-surface-2" />
      <div className="mt-6 h-48 animate-pulse rounded-xl bg-surface-2" />
    </div>
  );
}

/**
 * One page layout for every media kind; sections appear when they have content.
 * The item and its credits are loaded before rendering (so not-found and
 * redirects get real HTTP statuses); children and related works stream in.
 */
export function MediaPage({
  media,
  credits,
  cursor,
  viewer,
}: {
  media: MediaDetail;
  credits: CreditGroups;
  cursor?: string;
  /** The signed-in account, if any (for the tracking panel). */
  viewer: { id: string; username: string } | null;
}) {
  const signedIn = viewer !== null;
  const verb = media.kind === 'album' || media.kind === 'track' ? 'listen' : 'watch';
  return (
    <article className="mx-auto w-full max-w-6xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <Breadcrumbs media={media} />
      <Hero media={media} credits={credits} />
      <div className="mt-10 grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <TrackerPanel
          media={{ id: media.id, kind: media.kind, title: media.title }}
          signedIn={signedIn}
          returnTo={mediaHref(media.address)}
          diaryHref={viewer ? profileHref(viewer.username, 'diary') : null}
          username={viewer?.username ?? null}
        />
        <Suspense fallback={null}>
          <StatsSummary mediaId={media.id} verb={verb} />
        </Suspense>
      </div>
      <Suspense fallback={null}>
        <AvailabilitySection media={media} />
      </Suspense>
      <SiblingNav media={media} />
      <div className="mt-14">
        {media.childKind ? (
          <Suspense fallback={<SectionSkeleton />}>
            <ChildrenSection media={media} cursor={cursor} signedIn={signedIn} />
          </Suspense>
        ) : null}
        <Credits credits={credits} media={media} />
        {media.kind === 'film' || media.kind === 'series' || media.kind === 'album' ? (
          <Suspense fallback={null}>
            <MoodsSection mediaId={media.id} />
          </Suspense>
        ) : null}
        <Suspense fallback={<SectionSkeleton />}>
          <ReviewsSection mediaId={media.id} viewerId={viewer?.id ?? null} />
        </Suspense>
        <Suspense fallback={null}>
          <DiscussionsSection
            about={{ kind: 'media', mediaId: media.id, mediaKind: media.kind, title: media.title }}
            signedIn={signedIn}
          />
        </Suspense>
        <Suspense fallback={null}>
          <ListsSection mediaId={media.id} title={media.title} />
        </Suspense>
        <Suspense fallback={null}>
          <Related mediaId={media.id} />
        </Suspense>
      </div>
    </article>
  );
}
