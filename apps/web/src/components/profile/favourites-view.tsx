import type { FavouriteCategory, Favourites } from '@rewatch/contracts';
import Link from 'next/link';
import { Portrait } from '@/components/media/artwork';
import { MediaCard } from '@/components/media/media-card';
import { cn } from '@/lib/cn';
import { personHref } from '@/lib/media';
import { NextArrow } from '@/components/ui/icons';

export const FAVOURITE_LABEL: Record<FavouriteCategory, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
  album: 'Albums',
  track: 'Songs',
  artist: 'Artists',
};

/** The pinned favourites shelf; empty categories are left out. */
export function FavouritesView({ favourites, self }: { favourites: Favourites; self: boolean }) {
  const filled = favourites.categories.filter((category) => category.items.length > 0);
  if (filled.length === 0) {
    return (
      <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
        <p className="font-display text-2xl">
          {self ? 'Pin your favourites' : 'No favourites yet'}
        </p>
        <p className="mx-auto mt-2 max-w-sm text-muted">
          {self
            ? 'Five films, series, anime, albums, songs and artists that say who you are.'
            : 'Nothing pinned here so far.'}
        </p>
        {self ? (
          <Link
            href="/settings/profile#favourites"
            className="mt-6 inline-block text-sm font-medium text-accent hover:underline"
          >
            Choose favourites <NextArrow />
          </Link>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-12">
      {filled.map(({ category, items }) => {
        const square = category === 'album' || category === 'track';
        return (
          <section key={category} aria-labelledby={`fav-${category}`}>
            <h3
              id={`fav-${category}`}
              className="mb-4 text-xs font-medium uppercase tracking-[0.16em] text-subtle"
            >
              {FAVOURITE_LABEL[category]}
            </h3>
            {category === 'artist' ? (
              <ul className="flex flex-wrap gap-6">
                {items.map((item) =>
                  item.person ? (
                    <li key={item.person.id}>
                      <Link
                        href={personHref(item.person)}
                        className="group flex w-28 flex-col items-center gap-3 text-center"
                      >
                        <Portrait
                          seed={item.person.id}
                          name={item.person.name}
                          src={item.person.imageUrl}
                          size="lg"
                          className="size-28! text-5xl"
                        />
                        <span className="text-sm font-medium group-hover:text-accent">
                          {item.person.name}
                        </span>
                      </Link>
                    </li>
                  ) : null,
                )}
              </ul>
            ) : (
              <div
                className={cn(
                  'grid gap-x-4 gap-y-6',
                  square ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-3 sm:grid-cols-5',
                )}
              >
                {items.map((item) =>
                  item.media ? <MediaCard key={item.media.id} media={item.media} /> : null,
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
