import type { CreditRole, MediaKind, RelationType } from '@rewatch/contracts';
import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import {
  externalIds,
  media,
  mediaCredits,
  mediaGenres,
  mediaRelations,
  people,
  providerFetches,
  type MediaRow,
  type PersonRow,
} from '../../db/schema';
import type { FetchRecord } from './http';
import type { ExternalRef } from './types';

export type MediaWrite = Partial<
  Pick<
    MediaRow,
    | 'title'
    | 'originalTitle'
    | 'sortTitle'
    | 'overview'
    | 'tagline'
    | 'releaseDate'
    | 'releaseYear'
    | 'endDate'
    | 'runtimeMinutes'
    | 'durationMs'
    | 'status'
    | 'originalLanguage'
    | 'countries'
    | 'posterUrl'
    | 'backdropUrl'
    | 'isAdult'
    | 'contentRating'
    | 'explicit'
  >
>;

export type PersonWrite = Partial<
  Pick<
    PersonRow,
    | 'name'
    | 'sortName'
    | 'bio'
    | 'imageUrl'
    | 'bornOn'
    | 'diedOn'
    | 'formedYear'
    | 'disbandedYear'
    | 'country'
  >
>;

export interface CreditWrite {
  personId: string;
  role: CreditRole;
  characterName: string | null;
  position: number;
  isPrimary: boolean;
}

/** `(namespace, id)` pairs as two parallel arrays for `unnest`. */
function refArrays(refs: ExternalRef[]) {
  return {
    namespaces: refs.map((ref) => ref.namespace),
    ids: refs.map((ref) => ref.id),
  };
}

export type RequestRow = {
  id: string;
  user_id: string;
  provider: string;
  kind: string;
  external_id: string;
  status: 'queued' | 'imported' | 'skipped' | 'failed';
  media_id: string | null;
  reason: string | null;
};

const REQUEST_COLUMNS = sql`id, user_id, provider, kind, external_id, status, media_id, reason`;

export const catalogImportRepository = {
  // ── Requests to add a work from a provider (ADR-045) ──────────────────────

  /** One person's requests are counted and added under this lock, so the allowance cannot be raced. */
  async lockRequester(tx: DbExecutor, userId: string): Promise<void> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`catalog_requests:${userId}`}, 0))`,
    );
  },

  async requestsSince(db: DbExecutor, userId: string, seconds: number): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM catalog_requests
      WHERE user_id = ${userId}::uuid AND created_at > now() - make_interval(secs => ${seconds})
    `);
    return result.rows[0]!.n;
  },

  /** Works waiting to be imported (however many people asked for each). */
  async openThingCount(db: DbExecutor): Promise<number> {
    const result = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM (
        SELECT DISTINCT provider, kind, external_id FROM catalog_requests WHERE status = 'queued'
      ) AS open
    `);
    return result.rows[0]!.n;
  },

  /** Requests for one thing are added and counted under this lock, so only the first queues the job. */
  async lockThing(
    tx: DbExecutor,
    thing: { provider: string; kind: string; externalId: string },
  ): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(
      ${`catalog_request_thing:${thing.provider}:${thing.kind}:${thing.externalId}`}, 0))`);
  },

  async insertRequest(
    tx: DbExecutor,
    values: { userId: string; provider: string; kind: string; externalId: string },
  ): Promise<RequestRow> {
    const result = await tx.execute<RequestRow>(sql`
      INSERT INTO catalog_requests (user_id, provider, kind, external_id)
      VALUES (${values.userId}::uuid, ${values.provider}, ${values.kind}, ${values.externalId})
      RETURNING ${REQUEST_COLUMNS}
    `);
    return result.rows[0]!;
  },

  /** The open requests for a thing: this person's own (when `userId`), or anybody's. */
  async findOpenRequest(
    db: DbExecutor,
    thing: { provider: string; kind: string; externalId: string },
    userId?: string,
  ): Promise<RequestRow | undefined> {
    const result = await db.execute<RequestRow>(sql`
      SELECT ${REQUEST_COLUMNS} FROM catalog_requests
      WHERE provider = ${thing.provider} AND kind = ${thing.kind}
        AND external_id = ${thing.externalId} AND status = 'queued'
        ${userId ? sql`AND user_id = ${userId}::uuid` : sql``}
      LIMIT 1
    `);
    return result.rows[0];
  },

  async findRequest(db: DbExecutor, id: string, userId: string): Promise<RequestRow | undefined> {
    const result = await db.execute<RequestRow>(sql`
      SELECT ${REQUEST_COLUMNS} FROM catalog_requests
      WHERE id = ${id}::uuid AND user_id = ${userId}::uuid
    `);
    return result.rows[0];
  },

  /** Closes the open request(s) for a thing, whoever asked: the work is there for them all. */
  async finishRequests(
    db: DbExecutor,
    values: { provider: string; kind: string; externalId: string },
    outcome: { status: 'imported' | 'skipped' | 'failed'; mediaId?: string; reason?: string },
  ): Promise<number> {
    const result = await db.execute(sql`
      UPDATE catalog_requests SET status = ${outcome.status},
        media_id = ${outcome.status === 'imported' ? (outcome.mediaId ?? null) : null}::uuid,
        reason = ${outcome.reason ?? null}, finished_at = now()
      WHERE provider = ${values.provider} AND kind = ${values.kind}
        AND external_id = ${values.externalId} AND status = 'queued'
    `);
    return result.rowCount ?? 0;
  },

  /** Requests nobody finished within a day failed (the job gave up or the worker was away). */
  async failStaleRequests(db: DbExecutor, olderThanHours: number): Promise<number> {
    const result = await db.execute(sql`
      UPDATE catalog_requests SET status = 'failed', reason = 'timeout', finished_at = now()
      WHERE status = 'queued' AND created_at < now() - make_interval(hours => ${olderThanHours})
    `);
    return result.rowCount ?? 0;
  },

  async pruneRequests(db: DbExecutor, olderThanDays: number): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM catalog_requests
      WHERE status <> 'queued' AND created_at < now() - make_interval(days => ${olderThanDays})
    `);
    return result.rowCount ?? 0;
  },

  /**
   * Transaction-scoped advisory locks, taken in a stable order so concurrent
   * imports touching the same works or people serialise instead of deadlocking.
   */
  async lock(tx: DbExecutor, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const sorted = [...new Set(keys)].sort();
    await tx.execute(sql`
      SELECT count(pg_advisory_xact_lock(hashtextextended(k, 0)))
      FROM (SELECT k FROM unnest(${sql.param(sorted)}::text[]) AS k ORDER BY k) AS ordered
    `);
  },

  /**
   * The top-level works already holding these ids, keyed `namespace:id` (merged rows
   * resolve to their survivor). For marking provider search hits that are already here.
   */
  async worksByExternalIds(db: DbExecutor, refs: ExternalRef[]): Promise<Map<string, string>> {
    if (refs.length === 0) return new Map();
    const { namespaces, ids } = refArrays(refs);
    const result = await db.execute<{ namespace: string; external_id: string; id: string }>(sql`
      SELECT ref.namespace, ref.external_id, target.id
      FROM unnest(${sql.param(namespaces)}::text[], ${sql.param(ids)}::text[]) AS ref(namespace, external_id)
      JOIN ${externalIds} e ON e.namespace = ref.namespace AND e.external_id = ref.external_id
      JOIN ${media} m ON m.id = e.media_id
      JOIN ${media} target ON target.id = coalesce(m.merged_into_id, m.id)
      WHERE target.parent_id IS NULL AND NOT target.is_adult
    `);
    return new Map(result.rows.map((row) => [`${row.namespace}:${row.external_id}`, row.id]));
  },

  /** Media already holding any of these ids (merged rows resolve to their target). */
  async findMediaByExternalIds(
    tx: DbExecutor,
    refs: ExternalRef[],
  ): Promise<Array<{ id: string; kind: MediaKind; parentId: string | null }>> {
    if (refs.length === 0) return [];
    const { namespaces, ids } = refArrays(refs);
    const result = await tx.execute<{
      id: string;
      kind: MediaKind;
      parent_id: string | null;
    }>(sql`
      SELECT target.id, target.kind, target.parent_id
      FROM unnest(${sql.param(namespaces)}::text[], ${sql.param(ids)}::text[]) AS ref(namespace, external_id)
      JOIN ${externalIds} e ON e.namespace = ref.namespace AND e.external_id = ref.external_id
      JOIN ${media} m ON m.id = e.media_id
      JOIN ${media} target ON target.id = coalesce(m.merged_into_id, m.id)
      GROUP BY target.id, target.kind, target.parent_id, target.created_at
      ORDER BY target.created_at
    `);
    return result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      parentId: row.parent_id,
    }));
  },

  /**
   * Fallback identity for providers that share no ids (e.g. AniList ↔ TMDB):
   * the same kind, a matching title or original title (accent/case-insensitive),
   * a release year within one, and no id from the incoming provider already,
   * so two different works of one provider are never folded together.
   */
  async findMediaByTitle(
    tx: DbExecutor,
    params: { kind: MediaKind; titles: string[]; year: number; providerPrefix: string },
  ): Promise<string[]> {
    const result = await tx.execute<{ id: string }>(sql`
      SELECT m.id FROM ${media} m
      WHERE m.kind = ${params.kind}
        AND m.parent_id IS NULL
        AND m.merged_into_id IS NULL
        AND abs(m.release_year - ${params.year}) <= 1
        AND (immutable_unaccent(lower(m.title)) = ANY(${sql.param(params.titles)}::text[])
          OR immutable_unaccent(lower(m.original_title)) = ANY(${sql.param(params.titles)}::text[]))
        AND NOT EXISTS (
          SELECT 1 FROM ${externalIds} e
          WHERE e.media_id = m.id AND split_part(e.namespace, ':', 1) = ${params.providerPrefix}
        )
      LIMIT 2
    `);
    return result.rows.map((row) => row.id);
  },

  async normalizeTitles(tx: DbExecutor, titles: string[]): Promise<string[]> {
    const result = await tx.execute<{ t: string }>(sql`
      SELECT DISTINCT immutable_unaccent(lower(t)) AS t FROM unnest(${sql.param(titles)}::text[]) AS t
    `);
    return result.rows.map((row) => row.t);
  },

  async findChild(
    tx: DbExecutor,
    parentId: string,
    discNumber: number | null,
    position: number,
  ): Promise<string | undefined> {
    const result = await tx.execute<{ id: string }>(sql`
      SELECT id FROM ${media}
      WHERE parent_id = ${parentId}
        AND coalesce(disc_number, 1) = ${discNumber ?? 1}
        AND position = ${position}
    `);
    return result.rows[0]?.id;
  },

  /** Slugs already used by this kind among the candidates or their numbered variants. */
  async takenSlugs(
    tx: DbExecutor,
    table: 'media' | 'people',
    kind: MediaKind | null,
    candidates: string[],
    numberedBase: string,
  ): Promise<Set<string>> {
    const pattern = `${numberedBase.replace(/[\\%_]/g, '\\$&')}-%`;
    const result =
      table === 'media'
        ? await tx.execute<{ slug: string }>(sql`
            SELECT slug FROM ${media}
            WHERE kind = ${kind} AND (slug = ANY(${sql.param(candidates)}::text[]) OR slug LIKE ${pattern})
          `)
        : await tx.execute<{ slug: string }>(sql`
            SELECT slug FROM ${people}
            WHERE slug = ANY(${sql.param(candidates)}::text[]) OR slug LIKE ${pattern}
          `);
    return new Set(result.rows.map((row) => row.slug));
  },

  async insertMedia(
    tx: DbExecutor,
    values: MediaWrite & {
      kind: MediaKind;
      title: string;
      parentId: string | null;
      position: number | null;
      discNumber: number | null;
      slug: string | null;
      attributes: Record<string, string | number | boolean>;
    },
  ): Promise<string> {
    const [row] = await tx.insert(media).values(values).returning({ id: media.id });
    return row!.id;
  },

  /** Writes only the provided fields; attributes are merged, never replaced. */
  async updateMedia(
    tx: DbExecutor,
    id: string,
    values: MediaWrite,
    attributes: Record<string, string | number | boolean>,
  ): Promise<void> {
    const hasAttributes = Object.keys(attributes).length > 0;
    if (Object.keys(values).length === 0 && !hasAttributes) return;
    await tx
      .update(media)
      .set({
        ...values,
        ...(hasAttributes
          ? { attributes: sql`${media.attributes} || ${JSON.stringify(attributes)}::jsonb` }
          : {}),
      })
      .where(eq(media.id, id));
  },

  async markRefreshed(tx: DbExecutor, id: string): Promise<void> {
    await tx
      .update(media)
      .set({ metadataRefreshedAt: sql`now()` })
      .where(eq(media.id, id));
  },

  async updateChildCount(tx: DbExecutor, id: string): Promise<void> {
    await tx.execute(sql`
      UPDATE ${media} SET child_count = (SELECT count(*) FROM ${media} c WHERE c.parent_id = ${id})
      WHERE id = ${id}
    `);
  },

  /** Adds ids not yet known; an id already owned by another row is left alone. */
  async addExternalIds(
    tx: DbExecutor,
    owner: { mediaId: string } | { personId: string },
    refs: ExternalRef[],
  ): Promise<void> {
    if (refs.length === 0) return;
    const { namespaces, ids } = refArrays(refs);
    if ('mediaId' in owner) {
      await tx.execute(sql`
        INSERT INTO ${externalIds} (media_id, namespace, external_id)
        SELECT ${owner.mediaId}::uuid, ns, eid FROM unnest(${sql.param(namespaces)}::text[], ${sql.param(ids)}::text[]) AS r(ns, eid)
        ON CONFLICT (namespace, external_id) WHERE media_id IS NOT NULL DO NOTHING
      `);
    } else {
      await tx.execute(sql`
        INSERT INTO ${externalIds} (person_id, namespace, external_id)
        SELECT ${owner.personId}::uuid, ns, eid FROM unnest(${sql.param(namespaces)}::text[], ${sql.param(ids)}::text[]) AS r(ns, eid)
        ON CONFLICT (namespace, external_id) WHERE person_id IS NOT NULL DO NOTHING
      `);
    }
  },

  /**
   * Replaces this source's genres; unknown slugs are ignored. Providers list the
   * most defining genres first, so list order becomes a decreasing weight.
   */
  async replaceGenres(
    tx: DbExecutor,
    mediaId: string,
    source: string,
    slugs: string[],
  ): Promise<void> {
    await tx
      .delete(mediaGenres)
      .where(and(eq(mediaGenres.mediaId, mediaId), eq(mediaGenres.source, source)));
    if (slugs.length === 0) return;
    await tx.execute(sql`
      INSERT INTO ${mediaGenres} (media_id, genre_id, weight, source)
      SELECT ${mediaId}::uuid, g.id, greatest(1 - (s.ord - 1) * 0.1, 0.1), ${source}
      FROM unnest(${sql.param(slugs)}::text[]) WITH ORDINALITY AS s(slug, ord)
      JOIN genres g ON g.slug = s.slug
      ON CONFLICT DO NOTHING
    `);
  },

  async findPersonByExternalIds(tx: DbExecutor, refs: ExternalRef[]): Promise<string | undefined> {
    const { namespaces, ids } = refArrays(refs);
    const result = await tx.execute<{ id: string }>(sql`
      SELECT coalesce(p.merged_into_id, p.id) AS id
      FROM unnest(${sql.param(namespaces)}::text[], ${sql.param(ids)}::text[]) AS ref(namespace, external_id)
      JOIN ${externalIds} e ON e.namespace = ref.namespace AND e.external_id = ref.external_id
      JOIN ${people} p ON p.id = e.person_id
      ORDER BY p.created_at
      LIMIT 1
    `);
    return result.rows[0]?.id;
  },

  /**
   * Cross-provider identity for people: someone already credited on the same
   * work under the same name (accent/case-insensitive) is the same person.
   */
  async findCoCreditedPerson(
    tx: DbExecutor,
    mediaId: string,
    name: string,
  ): Promise<string | undefined> {
    const result = await tx.execute<{ id: string }>(sql`
      SELECT DISTINCT coalesce(p.merged_into_id, p.id) AS id
      FROM ${mediaCredits} c JOIN ${people} p ON p.id = c.person_id
      WHERE c.media_id = ${mediaId}
        AND immutable_unaccent(lower(p.name)) = immutable_unaccent(lower(${name}))
      LIMIT 2
    `);
    return result.rows.length === 1 ? result.rows[0]!.id : undefined;
  },

  async insertPerson(
    tx: DbExecutor,
    values: PersonWrite & { kind: PersonRow['kind']; name: string; slug: string },
  ): Promise<string> {
    const [row] = await tx.insert(people).values(values).returning({ id: people.id });
    return row!.id;
  },

  async updatePerson(tx: DbExecutor, id: string, values: PersonWrite): Promise<void> {
    if (Object.keys(values).length === 0) return;
    await tx.update(people).set(values).where(eq(people.id, id));
  },

  async replaceCredits(
    tx: DbExecutor,
    mediaId: string,
    source: string,
    credits: CreditWrite[],
  ): Promise<void> {
    await tx
      .delete(mediaCredits)
      .where(and(eq(mediaCredits.mediaId, mediaId), eq(mediaCredits.source, source)));
    if (credits.length === 0) return;
    await tx
      .insert(mediaCredits)
      .values(credits.map((credit) => ({ ...credit, mediaId, source })))
      .onConflictDoNothing();
  },

  async replaceRelations(
    tx: DbExecutor,
    fromMediaId: string,
    source: string,
    relations: Array<{ toMediaId: string; type: RelationType; position: number }>,
  ): Promise<void> {
    await tx
      .delete(mediaRelations)
      .where(and(eq(mediaRelations.fromMediaId, fromMediaId), eq(mediaRelations.source, source)));
    const valid = relations.filter((relation) => relation.toMediaId !== fromMediaId);
    if (valid.length === 0) return;
    await tx
      .insert(mediaRelations)
      .values(valid.map((relation) => ({ ...relation, fromMediaId, source })))
      .onConflictDoNothing();
  },

  // ── fetch log & refresh ─────────────────────────────────────────────────────

  async recordFetch(db: DbExecutor, entry: FetchRecord): Promise<void> {
    await db.insert(providerFetches).values({
      provider: entry.provider,
      requestKey: entry.requestKey.slice(0, 2000),
      status: entry.status,
      payload: entry.payload,
    });
  },

  async pruneFetches(db: DbExecutor, olderThanDays: number): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM ${providerFetches} WHERE fetched_at < now() - make_interval(days => ${olderThanDays})
    `);
    return result.rowCount ?? 0;
  },

  /**
   * Top-level works not refreshed for `olderThanDays`, with the id a given
   * provider namespace knows them by, oldest first.
   */
  async staleWorks(
    db: DbExecutor,
    namespaces: string[],
    olderThanDays: number,
    limit: number,
  ): Promise<Array<{ kind: MediaKind; namespace: string; externalId: string }>> {
    if (namespaces.length === 0) return [];
    const result = await db.execute<{
      kind: MediaKind;
      namespace: string;
      external_id: string;
    }>(sql`
      SELECT kind, namespace, external_id FROM (
        SELECT DISTINCT ON (m.id) m.kind, e.namespace, e.external_id, m.metadata_refreshed_at
        FROM ${media} m
        JOIN ${externalIds} e ON e.media_id = m.id AND e.namespace = ANY(${sql.param(namespaces)}::text[])
        WHERE m.parent_id IS NULL
          AND m.merged_into_id IS NULL
          AND (m.metadata_refreshed_at IS NULL
            OR m.metadata_refreshed_at < now() - make_interval(days => ${olderThanDays}))
        ORDER BY m.id, e.namespace
      ) AS stale
      ORDER BY metadata_refreshed_at NULLS FIRST
      LIMIT ${limit}
    `);
    return result.rows.map((row) => ({
      kind: row.kind,
      namespace: row.namespace,
      externalId: row.external_id,
    }));
  },
};
