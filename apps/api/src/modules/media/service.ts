import {
  CREDIT_ROLES,
  SLUGGED_KINDS,
  type CreditGroups,
  type GenreList,
  type LanguageList,
  type MediaDetail,
  type MediaSort,
  type MediaSummary,
  type Page,
  type RelatedMedia,
  type SluggedKind,
} from '@rewatch/contracts';
import type { DbExecutor } from '../../db/client';
import { decodeCursor, toPage } from '../../lib/cursor';
import { badRequest, notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { parseSearch } from '../search/query';
import { searchRepository } from '../search/repository';
import { bylineFor, toExternalLinks, toSummary } from './presenters';
import {
  mediaRepository as repo,
  type BylineCreditRow,
  type FactsFilter,
  type SummaryRow,
} from './repository';

const CREDITS_PER_ROLE = 100;
const SEARCH_LIMIT_MAX = 50;

/** What a browse cursor carries besides the id, per order. */
const CURSOR_KEY: Record<MediaSort, string> = { newest: 'd', popular: 'p', rating: 'a' };

const mediaNotFound = () => notFound('No such media');

export function createMediaService({ db }: { db: DbExecutor }) {
  /** Summaries with bylines, preserving input order. */
  async function present(rows: SummaryRow[]): Promise<MediaSummary[]> {
    const ids = new Set<string>();
    for (const row of rows) {
      ids.add(row.id);
      if (row.root_id) ids.add(row.root_id);
    }
    const credits = new Map<string, BylineCreditRow[]>();
    for (const credit of await repo.bylineCredits(db, [...ids])) {
      const list = credits.get(credit.media_id) ?? [];
      list.push(credit);
      credits.set(credit.media_id, list);
    }
    return rows.map((row) => toSummary(row, bylineFor(row, credits)));
  }

  /** Follows a merge redirect once; adult works are not served. */
  async function visibleDetailRow(id: string) {
    let row = await repo.findDetail(db, id);
    if (row?.merged_into_id) row = await repo.findDetail(db, row.merged_into_id);
    if (!row || row.is_adult) throw mediaNotFound();
    return row;
  }

  async function detail(id: string): Promise<MediaDetail> {
    const row = await visibleDetailRow(id);
    const ancestorIds = [row.root_id, row.parent_id].filter(
      (value, index, all): value is string => !!value && all.indexOf(value) === index,
    );
    const [genres, externalIds, siblings, ancestorRows] = await Promise.all([
      repo.genres(db, row.id),
      repo.externalIds(db, { mediaId: row.id }),
      repo.siblings(db, row),
      repo.summariesByIds(db, ancestorIds),
    ]);
    const neighbourRows = [siblings.previous, siblings.next].filter(
      (value): value is SummaryRow => value !== null,
    );
    const [self, ...rest] = await present([
      row,
      ...ancestorIds.map((ancestorId) => ancestorRows.find((a) => a.id === ancestorId)!),
      ...neighbourRows,
    ]);
    const ancestors = rest.slice(0, ancestorIds.length);
    const neighbours = rest.slice(ancestorIds.length);
    return {
      ...self!,
      originalTitle: row.original_title,
      overview: row.overview,
      tagline: row.tagline,
      endDate: row.end_date,
      runtimeMinutes: row.runtime_minutes,
      durationMs: row.duration_ms,
      status: row.status,
      originalLanguage: row.original_language,
      contentRating: row.content_rating,
      countries: row.countries,
      backdropUrl: row.backdrop_url,
      discNumber: row.disc_number,
      attributes: row.attributes,
      genres,
      childKind: row.child_kind,
      childCount: row.child_count,
      ancestors,
      previous: siblings.previous ? neighbours.shift()! : null,
      next: siblings.next ? neighbours.shift()! : null,
      externalLinks: toExternalLinks(externalIds),
    };
  }

  return {
    async getById(id: string): Promise<MediaDetail> {
      return detail(id);
    },

    /** `/series/severance?season=1&episode=2` → that episode. */
    async getBySlug(
      kind: SluggedKind,
      slug: string,
      path: { season?: number; episode?: number } = {},
    ): Promise<MediaDetail> {
      if (path.season !== undefined && kind !== 'series') {
        throw badRequest('Only series have seasons');
      }
      let id = await repo.idBySlug(db, kind, slug);
      if (!id) throw mediaNotFound();
      for (const position of [path.season, path.episode]) {
        if (position === undefined) continue;
        id = await repo.childIdAt(db, id, position);
        if (!id) throw mediaNotFound();
      }
      return detail(id);
    },

    async children(
      id: string,
      page: { limit: number; cursor?: string },
    ): Promise<Page<MediaSummary>> {
      const parent = await visibleDetailRow(id);
      const after = page.cursor
        ? decodeCursor(page.cursor, ['d', 'p'], (c) => {
            if (typeof c.d !== 'number' || typeof c.p !== 'number') throw new Error('shape');
            return { disc: c.d, position: c.p };
          })
        : null;
      const rows = await repo.children(db, parent.id, after, page.limit);
      const result = toPage(
        rows,
        page.limit,
        (row) => row,
        (row) => ({ d: row.disc, p: row.position! }),
      );
      return { items: await present(result.items), nextCursor: result.nextCursor };
    },

    async credits(id: string): Promise<CreditGroups> {
      const row = await visibleDetailRow(id);
      const rows = await repo.credits(db, row.id, CREDITS_PER_ROLE);
      const groups = CREDIT_ROLES.map((role) => ({
        role,
        credits: rows
          .filter((credit) => credit.role === role)
          .map((credit) => ({
            person: {
              id: credit.person_id,
              kind: credit.person_kind,
              slug: credit.person_slug,
              name: credit.person_name,
              imageUrl: credit.person_image_url,
              domain: credit.person_domain,
            },
            characterName: credit.character_name,
            isPrimary: credit.is_primary,
          })),
      })).filter((group) => group.credits.length > 0);
      return { groups };
    },

    async related(id: string): Promise<RelatedMedia> {
      const row = await visibleDetailRow(id);
      const rows = await repo.relations(db, row.id);
      const items = await present(rows);
      return {
        items: rows.map((relation, index) => ({
          type: relation.relation_type,
          direction: relation.direction,
          media: items[index]!,
        })),
      };
    },

    /** Browse (newest first, paginated) or title search (`q`, best first, top `limit`). */
    async catalog(
      query: {
        kind?: SluggedKind;
        genre?: string;
        q?: string;
        sort?: MediaSort;
        decade?: number;
      } & FactsFilter,
      page: { limit: number; cursor?: string },
    ): Promise<Page<MediaSummary>> {
      if (query.q !== undefined) {
        // The pickers' typeahead: the best titles, ranked as the search page ranks them.
        const terms = parseSearch(query.q);
        if (!terms) return { items: [], nextCursor: null };
        const rows = await searchRepository.works(
          db,
          terms,
          // A picker offers every kind, songs too (the search page keeps them to their own tab).
          {
            kind: query.kind,
            kinds: SLUGGED_KINDS,
            genre: query.genre,
            language: query.language,
            rated: query.rated,
            explicit: query.explicit,
          },
          { offset: 0, limit: Math.min(page.limit, SEARCH_LIMIT_MAX) },
        );
        return { items: await present(rows.slice(0, SEARCH_LIMIT_MAX)), nextCursor: null };
      }
      const sort = query.sort ?? 'newest';
      const after = page.cursor
        ? decodeCursor(page.cursor, [CURSOR_KEY[sort], 'id'], (c) => {
            const key = c[CURSOR_KEY[sort]];
            if (sort === 'newest') {
              if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error('d');
            } else if (typeof key !== 'number' || !Number.isFinite(key)) {
              throw new Error('key');
            }
            if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
            return { key: key as string | number, id: c.id };
          })
        : null;
      const rows = await repo.catalogPage(db, { ...query, sort }, after, page.limit);
      const result = toPage(
        rows,
        page.limit,
        (row) => row,
        (row) => ({ [CURSOR_KEY[sort]]: row.sort_key, id: row.id }),
      );
      return { items: await present(result.items), nextCursor: result.nextCursor };
    },

    /** Kind and formats of visible works; unknown, merged or adult ids are absent. */
    async classify(ids: string[]) {
      const rows = await repo.classify(db, ids);
      return new Map(rows.map((row) => [row.id, { kind: row.kind, formats: row.formats }]));
    },

    /** Summaries for ids, in the given order; missing ids are skipped. */
    async summariesByIds(ids: string[]): Promise<MediaSummary[]> {
      const rows = await repo.summariesByIds(db, ids);
      const byId = new Map(rows.map((row) => [row.id, row]));
      return present(ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])));
    },

    async languages(kind: SluggedKind | undefined): Promise<LanguageList> {
      return { items: await repo.languageList(db, kind) };
    },

    async genres(kind: SluggedKind | undefined): Promise<GenreList> {
      const rows = await repo.genreList(db, kind);
      return {
        items: rows.map((row) => ({
          slug: row.slug,
          name: row.name,
          type: row.type,
          appliesTo: row.applies_to,
        })),
      };
    },

    present,
  };
}

export type MediaService = ReturnType<typeof createMediaService>;
