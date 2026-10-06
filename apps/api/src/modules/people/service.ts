import {
  CREDIT_ROLES,
  type CreditRole,
  type Page,
  type PersonCreditPage,
  type PersonDetail,
  type PersonSummary,
} from '@rewatch/contracts';
import type { DbExecutor } from '../../db/client';
import { decodeCursor, toPage } from '../../lib/cursor';
import { notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { toExternalLinks } from '../media/presenters';
import { mediaRepository } from '../media/repository';
import type { MediaService } from '../media/service';
import { parseSearch } from '../search/query';
import { searchRepository } from '../search/repository';
import { peopleRepository as repo, type PersonRowView } from './repository';

const SEARCH_LIMIT_MAX = 50;

export function toPersonSummary(row: PersonRowView): PersonSummary {
  return {
    id: row.id,
    kind: row.kind,
    slug: row.slug,
    name: row.name,
    imageUrl: row.image_url,
    domain: row.domain,
  };
}

export function createPeopleService({ db, media }: { db: DbExecutor; media: MediaService }) {
  async function bySlug(slug: string): Promise<PersonRowView> {
    let row = await repo.findBySlug(db, slug);
    if (row?.merged_into_id) row = await repo.findById(db, row.merged_into_id);
    if (!row) throw notFound('No such person');
    return row;
  }

  return {
    async getBySlug(slug: string): Promise<PersonDetail> {
      const row = await bySlug(slug);
      const [roles, externalIds] = await Promise.all([
        repo.roleCounts(db, row.id),
        mediaRepository.externalIds(db, { personId: row.id }),
      ]);
      return {
        ...toPersonSummary(row),
        sortName: row.sort_name,
        bio: row.bio,
        bornOn: row.born_on,
        diedOn: row.died_on,
        formedYear: row.formed_year,
        disbandedYear: row.disbanded_year,
        country: row.country,
        roles: roles
          .filter((entry) => (CREDIT_ROLES as readonly string[]).includes(entry.role))
          .map((entry) => ({ role: entry.role, count: entry.count })),
        externalLinks: toExternalLinks(externalIds),
      };
    },

    async credits(
      slug: string,
      role: CreditRole | undefined,
      page: { limit: number; cursor?: string },
    ): Promise<PersonCreditPage> {
      const person = await bySlug(slug);
      const after = page.cursor
        ? decodeCursor(page.cursor, ['d', 'id', 'r'], (c) => {
            if (typeof c.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.d)) throw new Error('d');
            if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
            if (typeof c.r !== 'string' || !(CREDIT_ROLES as readonly string[]).includes(c.r)) {
              throw new Error('r');
            }
            return { date: c.d, id: c.id, role: c.r };
          })
        : null;
      const rows = await repo.credits(db, person.id, role, after, page.limit);
      const result = toPage(
        rows,
        page.limit,
        (row) => row,
        (row) => ({ d: row.sort_date, id: row.id, r: row.credit_role }),
      );
      const summaries = await media.present(result.items);
      return {
        items: result.items.map((row, index) => ({
          media: summaries[index]!,
          role: row.credit_role,
          characterName: row.character_name,
        })),
        nextCursor: result.nextCursor,
      };
    },

    /** Summaries for ids (merged-away people are absent). */
    async summariesByIds(ids: string[]): Promise<Map<string, PersonSummary>> {
      const rows = await repo.findByIds(db, ids);
      return new Map(rows.map((row) => [row.id, toPersonSummary(row)]));
    },

    async search(q: string, limit: number): Promise<Page<PersonSummary>> {
      const terms = parseSearch(q);
      if (!terms) return { items: [], nextCursor: null };
      // A picker offers everyone: singers and cast alike.
      const rows = await searchRepository.people(db, terms, null, {
        offset: 0,
        limit: Math.min(limit, SEARCH_LIMIT_MAX),
      });
      return { items: rows.slice(0, SEARCH_LIMIT_MAX).map(toPersonSummary), nextCursor: null };
    },
  };
}

export type PeopleService = ReturnType<typeof createPeopleService>;
