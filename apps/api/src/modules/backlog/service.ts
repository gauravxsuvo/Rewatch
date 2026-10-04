import {
  BACKLOG_KINDS,
  BACKLOG_MAX_ITEMS,
  TrackingErrorCode,
  type BacklogAddBody,
  type BacklogItem,
  type BacklogUpdateBody,
  type MediaKind,
  type MediaSummary,
  type Page,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { decodeCursor, toPage } from '../../lib/cursor';
import { AppError, notFound } from '../../lib/errors';
import { slotKey, type OrderStore, type Placement } from '../../lib/ordering';
import { isUuid } from '../../lib/ids';
import type { Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import type { SocialService } from '../social/service';
import type { TrackingService } from '../tracking/service';
import { backlogRepository as repo, type BacklogRow, type BacklogSort } from './repository';

export interface BacklogServiceDeps {
  db: Database;
  media: MediaService;
  social: SocialService;
  tracking: TrackingService;
}

const invalidPlacement = (message: string) =>
  new AppError(400, TrackingErrorCode.InvalidPlacement, message, {
    fields: [{ path: 'body', message }],
  });

/** The order keys of one user's backlog, for the shared placement logic. */
const backlogOrder = (db: DbExecutor, userId: string): OrderStore => ({
  name: 'your backlog',
  keyOf: async (mediaId) => (await repo.find(db, userId, mediaId))?.position,
  edgeKey: (edge, exclude) => repo.edgeKey(db, userId, edge, exclude),
  neighbourKey: (key, side, exclude) => repo.neighbourKey(db, userId, key, side, exclude),
  renumber: async (keys) => {
    const ids = await repo.idsInOrder(db, userId);
    await repo.setPositions(db, userId, ids, keys(ids.length));
  },
});

export function createBacklogService({ db, media, social, tracking }: BacklogServiceDeps) {
  const slot = (tx: DbExecutor, userId: string, placement: Placement, exclude?: string) =>
    slotKey(backlogOrder(tx, userId), placement, exclude, invalidPlacement);

  async function summaryOf(mediaId: string): Promise<MediaSummary> {
    const [summary] = await media.summariesByIds([mediaId]);
    if (!summary) throw notFound('No such media');
    return summary;
  }

  const toItem = (row: BacklogRow, summary: MediaSummary): BacklogItem => ({
    media: summary,
    note: row.note,
    addedAt: new Date(row.added_at).toISOString(),
  });

  return {
    /**
     * Adds a work to the end (or start) of the queue. Adding what is already
     * there changes nothing but the note, if one is given.
     */
    async add(
      viewer: Viewer,
      body: BacklogAddBody,
    ): Promise<{ item: BacklogItem; created: boolean }> {
      const { row, created } = await tracking.run(viewer.userId, async (ctx) => {
        const info = await tracking.infoOf(ctx.tx, body.mediaId);
        if (!(BACKLOG_KINDS as readonly MediaKind[]).includes(info.kind)) {
          throw new AppError(
            400,
            TrackingErrorCode.NotBacklogKind,
            `A ${info.kind} cannot be queued; add the ${info.kind === 'track' ? 'album' : 'series'} instead`,
          );
        }
        await ctx.stats.touch([info.id]);
        const existing = await repo.find(ctx.tx, viewer.userId, info.id);
        if (existing) {
          if (body.note === undefined) return { row: existing, created: false };
          return {
            row: await repo.update(ctx.tx, viewer.userId, info.id, { note: body.note }),
            created: false,
          };
        }
        if ((await repo.count(ctx.tx, viewer.userId)) >= BACKLOG_MAX_ITEMS) {
          throw new AppError(
            409,
            TrackingErrorCode.BacklogFull,
            `Your backlog is full (${BACKLOG_MAX_ITEMS} items). Remove something first.`,
          );
        }
        const position = await slot(ctx.tx, viewer.userId, { to: body.to ?? 'last' });
        const row = await repo.insert(ctx.tx, viewer.userId, info.id, position, body.note ?? null);
        ctx.ledger.recordBacklog(info.id, 1);
        return { row, created: true };
      });
      return { item: toItem(row, await summaryOf(row.media_id)), created };
    },

    /** Moves an item (next to a neighbour, or to an end) and/or edits its note. */
    async move(viewer: Viewer, mediaId: string, body: BacklogUpdateBody): Promise<BacklogItem> {
      const row = await tracking.run(viewer.userId, async (ctx) => {
        const existing = await repo.find(ctx.tx, viewer.userId, mediaId);
        if (!existing) throw notFound('That is not in your backlog');
        const moving =
          body.to !== undefined || body.after !== undefined || body.before !== undefined;
        const position = moving ? await slot(ctx.tx, viewer.userId, body, mediaId) : undefined;
        if (position === undefined && body.note === undefined) return existing;
        return repo.update(ctx.tx, viewer.userId, mediaId, { position, note: body.note });
      });
      return toItem(row, await summaryOf(row.media_id));
    },

    /** Idempotent. */
    async remove(viewer: Viewer, mediaId: string): Promise<void> {
      await tracking.run(viewer.userId, async (ctx) => {
        await ctx.stats.touch([mediaId]);
        if (await repo.delete(ctx.tx, viewer.userId, mediaId)) {
          ctx.ledger.recordBacklog(mediaId, -1);
        }
      });
    },

    /** A user's backlog as the viewer may see it. */
    async list(
      viewer: Viewer | null,
      username: string,
      query: { kind?: MediaKind; sort: BacklogSort; limit: number; cursor?: string },
    ): Promise<Page<BacklogItem>> {
      const { owner } = await social.sectionOwner(viewer?.userId ?? null, username, 'backlog');
      const after = query.cursor
        ? decodeCursor(query.cursor, ['k', 'id'], (c) => {
            if (typeof c.k !== 'string' || c.k.length > 80) throw new Error('k');
            if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
            // Each sort's key must parse as its own type, or the database would reject it.
            if (query.sort === 'position' && !/^[0-9A-Za-z]+$/.test(c.k)) throw new Error('k');
            if (query.sort === 'popularity' && !/^\d{1,9}$/.test(c.k)) throw new Error('k');
            if (query.sort === 'release' && !/^\d{4}-\d{2}-\d{2}$/.test(c.k)) throw new Error('k');
            if (query.sort === 'added' && Number.isNaN(Date.parse(c.k))) throw new Error('k');
            return { key: c.k, id: c.id };
          })
        : null;
      const rows = await repo.page(db, owner.id, {
        kind: query.kind,
        sort: query.sort,
        after,
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => ({ k: row.sort_key, id: row.media_id }),
      );
      const summaries = new Map(
        (await media.summariesByIds(page.items.map((row) => row.media_id))).map((item) => [
          item.id,
          item,
        ]),
      );
      return {
        items: page.items.flatMap((row) => {
          const summary = summaries.get(row.media_id);
          return summary ? [toItem(row, summary)] : [];
        }),
        nextCursor: page.nextCursor,
      };
    },
  };
}

export type BacklogService = ReturnType<typeof createBacklogService>;
