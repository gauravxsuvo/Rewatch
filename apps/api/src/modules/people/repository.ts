import type { CreditRole, PersonKind } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { personDomain, RELEASE_SORT, type SummaryRow } from '../media/repository';

export type PersonRowView = {
  id: string;
  kind: PersonKind;
  slug: string;
  name: string;
  sort_name: string | null;
  bio: string | null;
  image_url: string | null;
  born_on: string | null;
  died_on: string | null;
  formed_year: number | null;
  disbanded_year: number | null;
  country: string | null;
  merged_into_id: string | null;
  domain: 'music' | 'screen';
};

export const PERSON_COLUMNS = sql`
  p.id, p.kind, p.slug, p.name, p.sort_name, p.bio, p.image_url,
  p.born_on::text AS born_on, p.died_on::text AS died_on, p.formed_year, p.disbanded_year,
  p.country, p.merged_into_id, ${personDomain(sql`p.id`)} AS domain`;

export const peopleRepository = {
  async findBySlug(db: DbExecutor, slug: string): Promise<PersonRowView | undefined> {
    const result = await db.execute<PersonRowView>(sql`
      SELECT ${PERSON_COLUMNS} FROM people p WHERE p.slug = ${slug}
    `);
    return result.rows[0];
  },

  async findById(db: DbExecutor, id: string): Promise<PersonRowView | undefined> {
    const result = await db.execute<PersonRowView>(sql`
      SELECT ${PERSON_COLUMNS} FROM people p WHERE p.id = ${id}
    `);
    return result.rows[0];
  },

  async findByIds(db: DbExecutor, ids: string[]): Promise<PersonRowView[]> {
    if (ids.length === 0) return [];
    const result = await db.execute<PersonRowView>(sql`
      SELECT ${PERSON_COLUMNS} FROM people p
      WHERE p.id = ANY(${sql.param(ids)}::uuid[]) AND p.merged_into_id IS NULL
    `);
    return result.rows;
  },

  /** Number of distinct top-level works per role (tracks roll up into their album). */
  async roleCounts(
    db: DbExecutor,
    personId: string,
  ): Promise<Array<{ role: CreditRole; count: number }>> {
    const result = await db.execute<{ role: CreditRole; count: number }>(sql`
      SELECT c.role, count(DISTINCT coalesce(p2.id, p1.id, m.id))::int AS count
      FROM media_credits c
      JOIN media m ON m.id = c.media_id
      LEFT JOIN media p1 ON p1.id = m.parent_id
      LEFT JOIN media p2 ON p2.id = p1.parent_id
      WHERE c.person_id = ${personId}
      GROUP BY c.role
      ORDER BY count DESC, c.role
    `);
    return result.rows;
  },

  /**
   * Works a person is credited on, rolled up to the top-level work (a track
   * credit lists the album), newest first, keyset-paginated on
   * (release sort key, work id, role) — all descending.
   */
  async credits(
    db: DbExecutor,
    personId: string,
    role: CreditRole | undefined,
    after: { date: string; id: string; role: string } | null,
    limit: number,
  ): Promise<
    Array<
      SummaryRow & { credit_role: CreditRole; character_name: string | null; sort_date: string }
    >
  > {
    const result = await db.execute<
      SummaryRow & { credit_role: CreditRole; character_name: string | null; sort_date: string }
    >(sql`
      WITH credited AS (
        SELECT coalesce(p2.id, p1.id, cm.id) AS work_id, c.role, min(c.character_name) AS character_name
        FROM media_credits c
        JOIN media cm ON cm.id = c.media_id
        LEFT JOIN media p1 ON p1.id = cm.parent_id
        LEFT JOIN media p2 ON p2.id = p1.parent_id
        WHERE c.person_id = ${personId} ${role ? sql`AND c.role = ${role}` : sql``}
        GROUP BY 1, 2
      )
      SELECT m.id, m.kind, m.title, m.release_date::text AS release_date, m.release_year,
        m.poster_url, m.position, NULL::uuid AS parent_id, NULL::uuid AS root_id,
        m.kind AS address_kind, m.slug AS address_slug, ARRAY[]::int[] AS address_path,
        cr.role AS credit_role, cr.character_name, ${RELEASE_SORT}::text AS sort_date
      FROM credited cr
      JOIN media m ON m.id = cr.work_id
      WHERE m.merged_into_id IS NULL AND NOT m.is_adult
        ${after ? sql`AND (${RELEASE_SORT}, m.id, cr.role) < (${after.date}::date, ${after.id}::uuid, ${after.role})` : sql``}
      ORDER BY ${RELEASE_SORT} DESC, m.id DESC, cr.role DESC
      LIMIT ${limit + 1}
    `);
    return result.rows;
  },
};
