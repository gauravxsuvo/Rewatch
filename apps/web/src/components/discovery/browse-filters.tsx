import { MEDIA_SORTS, type GenreList, type LanguageList, type MediaSort } from '@rewatch/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CheckIcon, CloseIcon } from '@/components/ui/icons';
import { FilterMenu } from '@/components/ui/filter-menu';
import { cn } from '@/lib/cn';
import { hasFacts } from '@/lib/facts';
import {
  browseHref,
  DECADES,
  decadeLabel,
  genreGroups,
  SORT_LABEL,
  type BrowseFilters,
} from '@/lib/discovery';
import { LanguageMenu, RatingMenu } from './fact-filters';

/** A pill-shaped choice inside a menu: filled when it is the current one. */
function Choice({
  href,
  current,
  children,
}: {
  href: string;
  current: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? 'true' : undefined}
      className={cn(
        'inline-flex h-8 items-center rounded-full px-3.5 text-sm transition-colors',
        current
          ? 'bg-fg font-medium text-bg'
          : 'text-fg ring-1 ring-inset ring-line hover:bg-surface-2 hover:ring-line-strong',
      )}
    >
      {children}
    </Link>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-subtle">{children}</p>
);

/**
 * Order, decade, genre, language and rating as menus in one row, instead of rows of chips. Each
 * choice is a link, so the page stays shareable and works without script. Genres are grouped
 * (format, genre, release type) so a long list reads as a few short ones. The rating menu offers
 * what the kind can use: age ratings for films and series, lyrics for albums, both for everything.
 */
export function BrowseFilterBar({
  genres,
  languages,
  filters,
}: {
  genres: GenreList['items'];
  languages: LanguageList['items'];
  filters: BrowseFilters;
}) {
  const { kind, genre, sort, decade, language, rated, explicit } = filters;
  const here = (changes: Partial<BrowseFilters>) =>
    browseHref({
      kind,
      genre,
      sort,
      decade,
      language,
      rated,
      explicit,
      ...changes,
      cursor: undefined,
    });
  const activeGenre = genres.find((item) => item.slug === genre);
  const order: MediaSort = sort ?? 'newest';
  const groups = genreGroups(genres);
  const anySet =
    order !== 'newest' ||
    decade !== undefined ||
    activeGenre !== undefined ||
    hasFacts({ language, rated, explicit });

  return (
    <div role="group" aria-label="Filters" className="mt-6 flex flex-wrap items-center gap-2">
      <FilterMenu label="Order" value={SORT_LABEL[order]} active={order !== 'newest'}>
        <ul className="min-w-44 space-y-0.5">
          {MEDIA_SORTS.map((value) => (
            <li key={value}>
              <Link
                href={here({ sort: value === 'newest' ? undefined : value })}
                aria-current={order === value ? 'true' : undefined}
                className="flex items-center justify-between gap-6 rounded-lg px-3 py-2 text-sm hover:bg-surface-2"
              >
                <span className={order === value ? 'font-medium' : ''}>{SORT_LABEL[value]}</span>
                {order === value ? <CheckIcon className="size-4 text-accent" /> : null}
              </Link>
            </li>
          ))}
        </ul>
      </FilterMenu>

      <FilterMenu
        label="Decade"
        value={decade ? decadeLabel(decade) : 'Any'}
        active={decade !== undefined}
      >
        <div className="flex max-w-80 flex-wrap gap-2">
          <Choice href={here({ decade: undefined })} current={decade === undefined}>
            Any decade
          </Choice>
          {DECADES.map((value) => (
            <Choice key={value} href={here({ decade: value })} current={decade === value}>
              {decadeLabel(value)}
            </Choice>
          ))}
        </div>
      </FilterMenu>

      <FilterMenu
        label="Genre"
        value={activeGenre?.name ?? 'All'}
        active={activeGenre !== undefined}
      >
        <div className="space-y-5 sm:min-w-[24rem]">
          <Choice href={here({ genre: undefined })} current={activeGenre === undefined}>
            All genres
          </Choice>
          {groups.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <Heading>{group.title}</Heading>
              <div className="flex flex-wrap gap-2">
                {group.items.map((item) => (
                  <Choice
                    key={item.slug}
                    href={here({ genre: item.slug })}
                    current={item.slug === genre}
                  >
                    {item.name}
                  </Choice>
                ))}
              </div>
            </section>
          ))}
        </div>
      </FilterMenu>

      <LanguageMenu languages={languages} facts={{ language }} hrefFor={here} />

      <RatingMenu
        facts={{ rated, explicit }}
        ages={kind !== 'album' && kind !== 'track'}
        lyrics={kind === undefined || kind === 'album' || kind === 'track'}
        hrefFor={here}
      />

      {anySet ? (
        <Link
          href={browseHref({ kind })}
          className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-muted transition-colors hover:text-fg"
        >
          <CloseIcon className="size-4" />
          Clear filters
        </Link>
      ) : null}
    </div>
  );
}
