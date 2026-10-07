import type { ImportableKind } from '@rewatch/contracts';
import { fold } from '../../search/query';
import {
  ProviderError,
  type MediaProvider,
  type NormalizedMedia,
  type ProviderHit,
} from '../types';
import { FIXTURE_CATALOG } from './fixture-catalog';

const wordsOf = (query: string): string[] =>
  fold(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** The primary artists of an album, as one name. */
function artistNames(album: NormalizedMedia): string | null {
  const names = album.credits
    .filter((credit) => credit.role === 'artist' && credit.isPrimary)
    .map((credit) => credit.person.name);
  return names.length > 0 ? names.join(' & ') : null;
}

function albumHit(album: NormalizedMedia): ProviderHit {
  return {
    kind: 'album',
    externalId: album.externalIds[0]!.id,
    title: album.title,
    year: album.releaseYear ?? null,
    posterUrl: album.posterUrl ?? null,
    byline: artistNames(album),
    overview: album.overview ? album.overview.slice(0, 200) : null,
  };
}

/** Offline provider over the curated catalog: no network, fully deterministic. */
export class FixtureProvider implements MediaProvider {
  readonly id = 'fixture' as const;
  readonly kinds = ['film', 'series', 'album'] as const;

  constructor(private readonly catalog: NormalizedMedia[] = FIXTURE_CATALOG) {}

  /** Every work, in seeding order (works before anything that relates to them). */
  entries(): Array<{ kind: ImportableKind; externalId: string }> {
    return this.catalog.map((item) => ({
      kind: item.kind as ImportableKind,
      externalId: item.externalIds[0]!.id,
    }));
  }

  private albums(): NormalizedMedia[] {
    return this.catalog.filter(
      (item) => item.kind === 'album' && item.externalIds[0]?.namespace === 'fixture:album',
    );
  }

  /** Songs whose title or artist has every word, each as the album it is on (offline stand-in). */
  async searchSongs(query: string, limit: number): Promise<ProviderHit[]> {
    const words = wordsOf(query);
    if (words.length === 0) return [];
    return this.albums()
      .flatMap((album) => {
        const byline = artistNames(album);
        const song = album.children.find((track) =>
          words.every((word) => fold(`${track.title} ${byline ?? ''}`).includes(word)),
        );
        return song
          ? [{ ...albumHit(album), title: song.title, overview: `From the album “${album.title}”` }]
          : [];
      })
      .slice(0, limit);
  }

  /** The albums whose artist has every word (offline stand-in). */
  async searchArtists(query: string, limit: number): Promise<ProviderHit[]> {
    const words = wordsOf(query);
    if (words.length === 0) return [];
    return this.albums()
      .filter((album) => words.every((word) => fold(artistNames(album) ?? '').includes(word)))
      .slice(0, limit)
      .map(albumHit);
  }

  /** Titles containing every word of the query (accents and case ignored): good enough offline. */
  async search(kind: ImportableKind, query: string, limit: number): Promise<ProviderHit[]> {
    const words = wordsOf(query);
    if (words.length === 0) return [];
    return this.catalog
      .filter((item) => item.kind === kind && item.externalIds[0]?.namespace === `fixture:${kind}`)
      .filter((item) => {
        const title = fold(`${item.title} ${item.originalTitle ?? ''}`);
        return words.every((word) => title.includes(word));
      })
      .slice(0, limit)
      .map((item) => ({
        kind,
        externalId: item.externalIds[0]!.id,
        title: item.title,
        year: item.releaseYear ?? null,
        posterUrl: item.posterUrl ?? null,
        byline:
          item.credits.find((credit) => credit.role === 'director' || credit.role === 'creator')
            ?.person.name ??
          item.credits.find((credit) => credit.role === 'artist' && credit.isPrimary)?.person
            .name ??
          null,
        overview: item.overview ? item.overview.slice(0, 200) : null,
      }));
  }

  async fetchMedia(kind: ImportableKind, externalId: string): Promise<NormalizedMedia> {
    const item = this.catalog.find(
      (entry) =>
        entry.kind === kind &&
        entry.externalIds[0]?.namespace === `fixture:${kind}` &&
        entry.externalIds[0].id === externalId,
    );
    if (!item) throw new ProviderError(this.id, 'not_found', `no ${kind} ${externalId}`);
    return structuredClone(item);
  }
}
