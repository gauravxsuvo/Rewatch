'use client';

import {
  FAVOURITE_CATEGORIES,
  FAVOURITES_PER_CATEGORY,
  type FavouriteCategory,
  type FavouriteItem,
  type Favourites,
  type MediaSummary,
  type Page,
  type PersonSummary,
} from '@rewatch/contracts';
import { useEffect, useId, useState } from 'react';
import { Artwork, Portrait } from '@/components/media/artwork';
import { FAVOURITE_LABEL } from '@/components/profile/favourites-view';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/forms';
import { cleanQuery, isSearchable } from '@/lib/search';
import { ArrowDownIcon, ArrowUpIcon, CloseIcon } from '@/components/ui/icons';

/** Where each category searches. */
const SEARCH: Record<FavouriteCategory, string> = {
  film: '/media?kind=film&limit=8&q=',
  series: '/media?kind=series&limit=8&q=',
  anime: '/media?genre=anime&limit=8&q=',
  album: '/media?kind=album&limit=8&q=',
  track: '/media?kind=track&limit=8&q=',
  artist: '/people?limit=8&q=',
};

type Candidate = { kind: 'media'; media: MediaSummary } | { kind: 'person'; person: PersonSummary };

const idOf = (item: FavouriteItem) => item.media?.id ?? item.person?.id ?? '';
const titleOf = (item: FavouriteItem) => item.media?.title ?? item.person?.name ?? '';

function Thumb({ item }: { item: FavouriteItem }) {
  if (item.person) {
    return (
      <Portrait
        seed={item.person.id}
        name={item.person.name}
        src={item.person.imageUrl}
        size="sm"
      />
    );
  }
  const media = item.media!;
  return (
    <Artwork
      seed={media.id}
      kind={media.kind}
      title={media.title}
      src={media.posterUrl}
      className="w-10 shrink-0 rounded [&_p]:hidden"
    />
  );
}

/** Debounced search; results are tagged with the query they answer, so stale ones never show. */
function useSearch(category: FavouriteCategory, query: string) {
  const q = cleanQuery(query);
  const key = `${category}:${q}`;
  const [found, setFound] = useState<{ key: string; items: Candidate[] }>({ key: '', items: [] });
  useEffect(() => {
    if (!isSearchable(q)) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      let items: Candidate[] = [];
      try {
        const path = `${SEARCH[category]}${encodeURIComponent(q)}`;
        items =
          category === 'artist'
            ? (await apiClient<Page<PersonSummary>>(path)).items.map((person): Candidate => ({
                kind: 'person',
                person,
              }))
            : (await apiClient<Page<MediaSummary>>(path)).items.map((media): Candidate => ({
                kind: 'media',
                media,
              }));
      } catch {
        // A failed search simply shows no suggestions.
      }
      if (!cancelled) setFound({ key: `${category}:${q}`, items });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [category, q]);
  return isSearchable(q) && found.key === key ? found.items : [];
}

/** Pick, order and remove up to five favourites per category; each change saves. */
export function FavouritesEditor({ initial }: { initial: Favourites }) {
  const [favourites, setFavourites] = useState(initial);
  const [category, setCategory] = useState<FavouriteCategory>('film');
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchId = useId();
  const results = useSearch(category, query);

  const items = favourites.categories.find((c) => c.category === category)?.items ?? [];
  const chosen = new Set(items.map(idOf));
  const full = items.length >= FAVOURITES_PER_CATEGORY;

  async function save(next: FavouriteItem[]) {
    setSaving(true);
    setError(null);
    try {
      const body = {
        items: next.map((item) =>
          item.person ? { personId: item.person.id } : { mediaId: item.media!.id },
        ),
      };
      setFavourites(
        await apiClient<Favourites>(`/me/favourites/${category}`, { method: 'PUT', body }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  function add(candidate: Candidate) {
    const item: FavouriteItem =
      candidate.kind === 'person'
        ? { position: items.length + 1, media: null, person: candidate.person }
        : { position: items.length + 1, media: candidate.media, person: null };
    setQuery('');
    void save([...items, item]);
  }

  function move(index: number, delta: -1 | 1) {
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    void save(next);
  }

  return (
    <div className="flex flex-col gap-6">
      <div role="tablist" aria-label="Category" className="flex flex-wrap gap-2">
        {FAVOURITE_CATEGORIES.map((value) => {
          const count = favourites.categories.find((c) => c.category === value)?.items.length ?? 0;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={value === category}
              onClick={() => {
                setCategory(value);
                setQuery('');
                setError(null);
              }}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors',
                value === category
                  ? 'bg-fg text-bg'
                  : 'text-muted ring-1 ring-inset ring-line hover:text-fg hover:ring-line-strong',
              )}
            >
              {FAVOURITE_LABEL[value]}
              <span className="text-xs tabular-nums opacity-60">{count}</span>
            </button>
          );
        })}
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {items.length > 0 ? (
        <ol className="divide-y divide-line rounded-xl ring-1 ring-line" aria-busy={saving}>
          {items.map((item, index) => (
            <li key={idOf(item)} className="flex items-center gap-3 px-3 py-2.5">
              <span className="w-4 text-right text-sm tabular-nums text-subtle">{index + 1}</span>
              <Thumb item={item} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{titleOf(item)}</span>
                {item.media ? (
                  <span className="block truncate text-xs text-subtle">
                    {[item.media.releaseYear, item.media.byline].filter(Boolean).join(' · ')}
                  </span>
                ) : null}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {[
                  {
                    Glyph: ArrowUpIcon,
                    label: 'Move up',
                    disabled: index === 0,
                    onClick: () => move(index, -1),
                  },
                  {
                    Glyph: ArrowDownIcon,
                    label: 'Move down',
                    disabled: index === items.length - 1,
                    onClick: () => move(index, 1),
                  },
                  {
                    Glyph: CloseIcon,
                    label: 'Remove',
                    disabled: false,
                    onClick: () => save(items.filter((_, i) => i !== index)),
                  },
                ].map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    aria-label={`${action.label} ${titleOf(item)}`}
                    disabled={action.disabled || saving}
                    onClick={action.onClick}
                    className="grid size-8 place-items-center rounded-full text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-30"
                  >
                    <action.Glyph className="size-4" />
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">
          Nothing pinned in {FAVOURITE_LABEL[category].toLowerCase()} yet.
        </p>
      )}

      <div className="relative">
        <label htmlFor={searchId} className="text-sm font-medium">
          {full ? 'Category full' : `Add ${category === 'artist' ? 'an artist' : 'a title'}`}
        </label>
        <input
          id={searchId}
          type="search"
          value={query}
          disabled={full || saving}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={
            full ? `Remove one to add another (max ${FAVOURITES_PER_CATEGORY})` : 'Search…'
          }
          autoComplete="off"
          className="mt-1.5 h-11 w-full rounded-lg bg-surface px-3.5 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
        />
        {results.length > 0 ? (
          <ul className="absolute z-20 mt-2 max-h-80 w-full overflow-auto rounded-xl bg-surface p-1.5 shadow-lg ring-1 ring-line">
            {results.map((candidate) => {
              const id = candidate.kind === 'person' ? candidate.person.id : candidate.media.id;
              const item: FavouriteItem =
                candidate.kind === 'person'
                  ? { position: 0, media: null, person: candidate.person }
                  : { position: 0, media: candidate.media, person: null };
              return (
                <li key={id}>
                  <button
                    type="button"
                    disabled={chosen.has(id)}
                    onClick={() => add(candidate)}
                    className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-2 disabled:opacity-40"
                  >
                    <Thumb item={item} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{titleOf(item)}</span>
                      {candidate.kind === 'media' ? (
                        <span className="block truncate text-xs text-subtle">
                          {[candidate.media.releaseYear, candidate.media.byline]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
