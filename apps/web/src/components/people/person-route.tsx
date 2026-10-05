import type { PersonCreditPage, PersonDetail } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cache, Suspense } from 'react';
import { Portrait } from '@/components/media/artwork';
import { DiscussionsSection } from '@/components/discussions/discussions-section';
import { MediaCard, MediaGrid } from '@/components/media/media-card';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format';
import { countryName, outboundLinks, personHref, ROLE_TAB } from '@/lib/media';
import { preview } from '@/lib/og-meta';
import { getViewer } from '@/lib/session';
import { NextArrow } from '@/components/ui/icons';

const getPerson = cache((slug: string) =>
  orNotFound(apiServer<PersonDetail>(`/people/${encodeURIComponent(slug)}`)),
);

function lifeLine(person: PersonDetail): string[] {
  const parts: string[] = [];
  if (person.kind === 'group') {
    parts.push(person.roles.some((r) => r.role === 'studio') ? 'Studio' : 'Band');
    if (person.formedYear) {
      parts.push(
        person.disbandedYear
          ? `${person.formedYear}–${person.disbandedYear}`
          : `Formed ${person.formedYear}`,
      );
    }
  } else {
    if (person.bornOn) parts.push(`Born ${formatDate(person.bornOn)}`);
    if (person.diedOn) parts.push(`Died ${formatDate(person.diedOn)}`);
  }
  if (person.country) parts.push(countryName(person.country));
  return parts;
}

export async function personMetadata(slug: string): Promise<Metadata> {
  const person = await getPerson(slug);
  return {
    title: person.name,
    description: person.bio ?? `${person.name} on Rewatch. Films, series and music.`,
    alternates: { canonical: personHref(person) },
    ...preview({
      title: person.name,
      description: person.bio ? person.bio.slice(0, 200) : `${person.name} on Rewatch.`,
      path: `/og/person/${encodeURIComponent(person.slug)}`,
      alt: `${person.name} on Rewatch`,
      canonical: personHref(person),
    }),
  };
}

/** Filmography / discography page shared by /person and /artist. */
export async function PersonRoute({
  slug,
  route,
  role,
  cursor,
}: {
  slug: string;
  route: 'person' | 'artist';
  role?: string;
  cursor?: string;
}) {
  const person = await getPerson(slug);
  const canonical = personHref(person);
  if (canonical !== `/${route}/${slug}`) redirect(canonical);

  const roles = person.roles;
  const active = roles.find((r) => r.role === role)?.role ?? roles[0]?.role;
  const query = new URLSearchParams({ limit: '24' });
  if (active) query.set('role', active);
  if (cursor) query.set('cursor', cursor);
  const credits = active
    ? await orNotFound(
        apiServer<PersonCreditPage>(`/people/${encodeURIComponent(person.slug)}/credits?${query}`),
      )
    : { items: [], nextCursor: null };
  const viewer = await getViewer().catch(() => null);
  const square = credits.items.length > 0 && credits.items.every((c) => c.media.kind === 'album');
  const facts = lifeLine(person);

  return (
    <article className="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <header className="flex flex-col gap-6 sm:flex-row sm:items-center sm:gap-8">
        <Portrait seed={person.id} name={person.name} src={person.imageUrl} size="lg" />
        <div className="min-w-0">
          <p className="text-sm font-medium tracking-wide text-muted">
            {person.domain === 'music' ? 'Artist' : 'Person'}
          </p>
          <h1 className="mt-2 font-display text-4xl leading-[1.05] sm:text-5xl lg:text-6xl">
            {person.name}
          </h1>
          {facts.length > 0 ? (
            <p className="mt-3 text-sm text-subtle">{facts.join(' · ')}</p>
          ) : null}
        </div>
      </header>
      {person.bio ? (
        <p className="mt-8 max-w-2xl text-[15px] leading-relaxed">{person.bio}</p>
      ) : null}
      {outboundLinks(person.externalLinks).length > 0 ? (
        <p className="mt-5 flex flex-wrap gap-x-4 text-sm text-subtle">
          {outboundLinks(person.externalLinks).map((link) => (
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

      {roles.length > 0 ? (
        <nav aria-label="Credits" className="mt-12 flex gap-6 overflow-x-auto border-b border-line">
          {roles.map((entry) => {
            const current = entry.role === active;
            return (
              <Link
                key={entry.role}
                href={`${canonical}?role=${entry.role}`}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  '-mb-px flex shrink-0 items-baseline gap-1.5 border-b-2 pb-3 text-sm font-medium transition-colors',
                  current ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg',
                )}
              >
                {ROLE_TAB[entry.role] ?? entry.role}
                <span className="text-xs tabular-nums text-subtle">{entry.count}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}

      <div className="mt-8">
        {credits.items.length > 0 ? (
          <MediaGrid shape={square ? 'square' : 'poster'}>
            {credits.items.map((credit) => (
              <MediaCard
                key={`${credit.media.id}-${credit.role}`}
                media={credit.media}
                meta={
                  credit.characterName
                    ? `${credit.media.releaseYear ?? ''}${credit.media.releaseYear ? ' · ' : ''}as ${credit.characterName}`
                    : credit.media.releaseYear
                      ? String(credit.media.releaseYear)
                      : null
                }
              />
            ))}
          </MediaGrid>
        ) : (
          <p className="text-muted">No credits in the catalog yet.</p>
        )}
        {credits.nextCursor ? (
          <div className="mt-10">
            <Link
              href={`${canonical}?role=${active}&cursor=${encodeURIComponent(credits.nextCursor)}`}
              className="text-sm font-medium text-muted hover:text-fg"
            >
              More <NextArrow />
            </Link>
          </div>
        ) : null}
      </div>
      <div className="mt-14">
        <Suspense fallback={null}>
          <DiscussionsSection
            about={{ kind: 'person', personId: person.id, title: person.name }}
            slug={person.slug}
            signedIn={viewer !== null}
          />
        </Suspense>
      </div>
    </article>
  );
}
