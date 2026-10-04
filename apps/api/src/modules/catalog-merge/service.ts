import {
  CatalogMergeErrorCode,
  type MergeCandidate,
  type MergeCounts,
  type MergeEntity,
  type MergeLogEntry,
  type MergePreview,
  type MergeResult,
  type Page,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { decodeCursor, toPage } from '../../lib/cursor';
import { AppError, notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { activityRepository } from '../activity/repository';
import { auditRepository } from '../audit/repository';
import type { RequestContext, Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import { notificationRepository } from '../notifications/repository';
import type { PeopleService } from '../people/service';
import type { SocialService } from '../social/service';
import type { StatisticsService } from '../statistics/service';
import type { TrackingService } from '../tracking/service';
import { catalogMergeRepository as repo, type LockedRow } from './repository';

export interface CatalogMergeDeps {
  db: Database;
  media: MediaService;
  people: PeopleService;
  social: SocialService;
  tracking: TrackingService;
  statistics: StatisticsService;
  log?: { warn(obj: object, msg: string): void };
}

/** Kinds that stand on their own and can be merged; seasons, episodes and tracks go with their parent. */
const MERGEABLE_KINDS = new Set(['film', 'series', 'album']);
/** A big work has a lot to move; the merge may take longer than a request normally may. */
const MERGE_TIMEOUT_MS = 180_000;

const notMergeable = (message: string) =>
  new AppError(409, CatalogMergeErrorCode.NotMergeable, message);

export function createCatalogMergeService({
  db,
  media,
  people,
  social,
  tracking,
  statistics,
  log,
}: CatalogMergeDeps) {
  /** Locks both rows and refuses anything that cannot be merged; returns (duplicate, survivor). */
  async function check(
    tx: Parameters<Parameters<Database['transaction']>[0]>[0],
    entity: MergeEntity,
    fromId: string,
    intoId: string,
  ): Promise<{ from: LockedRow; into: LockedRow }> {
    if (fromId === intoId) throw notMergeable('A work cannot be merged into itself');
    const rows = await repo.lockRows(tx, entity, [fromId, intoId]);
    const from = rows.find((row) => row.id === fromId);
    const into = rows.find((row) => row.id === intoId);
    const what = entity === 'media' ? 'work' : 'person';
    if (!from || !into) throw notFound(`No such ${what}`);
    if (from.merged_into_id || into.merged_into_id) {
      throw notMergeable(`One of them has already been merged into another ${what}`);
    }
    if (entity === 'media') {
      if (from.parent_id || into.parent_id) {
        throw notMergeable('Seasons, episodes and tracks are merged with the series or album');
      }
      if (from.kind !== into.kind) throw notMergeable('Only works of the same kind can be merged');
      if (!MERGEABLE_KINDS.has(from.kind!))
        throw notMergeable('This kind of work cannot be merged');
    }
    return { from, into };
  }

  async function candidate(entity: MergeEntity, id: string): Promise<MergeCandidate> {
    if (entity === 'media') {
      const [summary] = await media.summariesByIds([id]);
      if (!summary) throw notFound('No such work');
      return { entity, media: summary };
    }
    const found = (await people.summariesByIds([id])).get(id);
    if (!found) throw notFound('No such person');
    return { entity, person: found };
  }

  return {
    /** What a merge would move and where the two collide, without changing anything. */
    async preview(entity: MergeEntity, fromId: string, intoId: string): Promise<MergePreview> {
      const counts = await db.transaction(async (tx) => {
        await check(tx, entity, fromId, intoId);
        if (entity === 'media') await repo.createMediaPairs(tx, fromId, intoId);
        else await repo.createPersonPairs(tx, fromId, intoId);
        return entity === 'media' ? repo.mediaCounts(tx) : repo.personCounts(tx);
      });
      return {
        entity,
        from: await candidate(entity, fromId),
        into: await candidate(entity, intoId),
        counts,
      };
    },

    /**
     * Merges the duplicate into the survivor in one transaction (ADR-048), refusing
     * when another merge is running. There is no undo; the counts say how much moved.
     */
    async merge(
      viewer: Viewer,
      entity: MergeEntity,
      body: { fromId: string; intoId: string; note?: string },
      ctx: RequestContext,
    ): Promise<MergeResult> {
      let hadChildren = false;
      const result = await db.transaction(async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${MERGE_TIMEOUT_MS}`));
        if (!(await repo.tryLock(tx))) {
          throw new AppError(
            409,
            CatalogMergeErrorCode.Busy,
            'Another merge is running. Try again in a moment.',
          );
        }
        const { from, into } = await check(tx, entity, body.fromId, body.intoId);
        let counts: MergeCounts;
        if (entity === 'media') {
          await repo.createMediaPairs(tx, body.fromId, body.intoId);
          counts = await repo.mediaCounts(tx);
          hadChildren = counts.matchedChildren > 0 || counts.movedChildren > 0;
          const { deletedReviews } = await repo.mergeMedia(tx);
          for (const reviewId of deletedReviews) {
            await activityRepository.unreviewed(tx, reviewId);
            await notificationRepository.removeBySubject(tx, reviewId);
          }
          const touched = await repo.touchedWorks(tx);
          await tracking.refreshStatsForWorks(touched, tx);
          // Rows moved between works: everyone who tracks them gets their statistics rebuilt.
          await statistics.invalidateForWorks(touched, tx);
        } else {
          await repo.createPersonPairs(tx, body.fromId, body.intoId);
          counts = await repo.personCounts(tx);
          await repo.mergePerson(tx);
        }
        const id = await repo.insertLog(tx, {
          entity,
          fromId: body.fromId,
          intoId: body.intoId,
          fromTitle: from.title,
          intoTitle: into.title,
          actorId: viewer.userId,
          note: body.note?.trim() || null,
          counts,
        });
        await auditRepository.record(tx, {
          action: 'catalog.merge',
          actorId: viewer.userId,
          ip: ctx.ip,
          metadata: { entity, fromId: body.fromId, intoId: body.intoId, mergeId: id, ...counts },
        });
        return { id, entity, intoId: body.intoId, counts };
      });
      // Series progress follows the episodes people have watched; the nightly job would do it too.
      if (hadChildren) {
        await tracking.repairProgress().catch((error: unknown) => {
          log?.warn({ error: String(error) }, 'progress repair after a merge failed');
        });
      }
      return result;
    },

    /** Works (or people) that look like this one, to find the duplicate. */
    async similar(entity: MergeEntity, id: string) {
      if (entity === 'media') {
        const ids = await repo.similarMedia(db, id, 10);
        const found = await media.summariesByIds(ids);
        return {
          entity,
          items: found.map<MergeCandidate>((summary) => ({ entity, media: summary })),
        };
      }
      const ids = await repo.similarPeople(db, id, 10);
      const found = await people.summariesByIds(ids);
      return {
        entity,
        items: ids.flatMap<MergeCandidate>((personId) =>
          found.has(personId) ? [{ entity, person: found.get(personId)! }] : [],
        ),
      };
    },

    /** The merges so far, newest first. */
    async log(page: { limit: number; cursor?: string }): Promise<Page<MergeLogEntry>> {
      const after = page.cursor
        ? decodeCursor(page.cursor, ['at', 'id'], (c) => {
            if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
            if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
            return { at: c.at, id: c.id };
          })
        : null;
      const rows = await repo.logPage(db, after, page.limit);
      const result = toPage(
        rows,
        page.limit,
        (row) => row,
        (row) => ({ at: row.created_at, id: row.id }),
      );
      const actors = await social.summariesByIds(
        result.items.flatMap((row) => (row.actor_id ? [row.actor_id] : [])),
      );
      return {
        items: result.items.map((row) => ({
          id: row.id,
          entity: row.entity,
          fromId: row.from_id,
          intoId: row.into_id,
          fromTitle: row.from_title,
          intoTitle: row.into_title,
          actor: row.actor_id ? (actors.get(row.actor_id) ?? null) : null,
          note: row.note,
          counts: row.moved,
          createdAt: row.created_at,
        })),
        nextCursor: result.nextCursor,
      };
    },
  };
}

export type CatalogMergeService = ReturnType<typeof createCatalogMergeService>;
