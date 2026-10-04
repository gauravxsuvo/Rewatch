import {
  ACTIVITY_BACKFILL_DAYS,
  type DiaryCreateBody,
  type DiaryCreated,
  type DiaryEntry,
  type DiaryUpdateBody,
  type MediaKind,
  type MediaSummary,
  type Page,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { decodeCursor, toPage } from '../../lib/cursor';
import { invalidField, notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import type { Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import type { SocialService } from '../social/service';
import { activityRepository } from '../activity/repository';
import { applyChange, type Change } from '../tracking/engine';
import { trackingRepository as trackingRepo } from '../tracking/repository';
import type { TrackingService } from '../tracking/service';
import { diaryRepository as repo, type DiaryRow } from './repository';

export interface DiaryServiceDeps {
  db: Database;
  media: MediaService;
  social: SocialService;
  tracking: TrackingService;
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** Matches the database check on `diary_entries.consumed_on`. */
const EARLIEST_DATE = '1900-01-01';

/**
 * People log from every timezone, so "today" may already be tomorrow in UTC:
 * entries up to one day ahead of UTC are accepted, further ones are not.
 */
function assertPlausibleDate(consumedOn: string): void {
  const tomorrow = isoDate(new Date(Date.now() + 86_400_000));
  if (consumedOn > tomorrow) {
    throw invalidField('body.consumedOn', 'The date cannot be in the future');
  }
  if (consumedOn < EARLIEST_DATE) {
    throw invalidField('body.consumedOn', 'The date is too far in the past');
  }
}

export function createDiaryService({ db, media, social, tracking }: DiaryServiceDeps) {
  async function summaryOf(mediaId: string): Promise<MediaSummary> {
    const [summary] = await media.summariesByIds([mediaId]);
    if (!summary) throw notFound('No such media');
    return summary;
  }

  const toEntry = (row: DiaryRow, summary: MediaSummary, revealRatings: boolean): DiaryEntry => ({
    id: row.id,
    media: summary,
    consumedOn: row.consumed_on,
    isRepeat: row.is_repeat,
    rating: revealRatings ? row.rating : null,
    liked: revealRatings ? row.liked : null,
    note: row.note,
    reviewId: row.review_id,
    createdAt: new Date(row.created_at).toISOString(),
  });

  /** An entry of the viewer's own, or 404 (other people's entries do not exist for them). */
  async function ownEntry(executor: DbExecutor, viewer: Viewer, id: string) {
    const row = await repo.find(executor, id);
    if (!row || row.user_id !== viewer.userId) throw notFound('No such diary entry');
    return row;
  }

  return {
    /**
     * These entries, for pages that point at them (the caller has checked the diary may be seen).
     * An entry's rating and like are shown only if its id is in `revealRatings`.
     */
    async byIds(
      ids: string[],
      revealRatings: ReadonlySet<string>,
    ): Promise<Map<string, DiaryEntry>> {
      const rows = await repo.findMany(db, ids);
      const summaries = new Map(
        (await media.summariesByIds([...new Set(rows.map((row) => row.media_id))])).map((item) => [
          item.id,
          item,
        ]),
      );
      return new Map(
        rows.flatMap((row) => {
          const summary = summaries.get(row.media_id);
          return summary
            ? [[row.id, toEntry(row, summary, revealRatings.has(row.id))] as const]
            : [];
        }),
      );
    },

    /**
     * Logs a watch or listen. It also marks the work completed, and a rating
     * or like given here becomes the current one (absent fields leave yours alone).
     */
    async create(viewer: Viewer, body: DiaryCreateBody): Promise<DiaryCreated> {
      const consumedOn = body.consumedOn ?? isoDate(new Date());
      assertPlausibleDate(consumedOn);
      const created = await tracking.run(viewer.userId, async (ctx) => {
        const info = await tracking.infoOf(ctx.tx, body.mediaId);
        await ctx.stats.touch([info.id]);
        const before = await trackingRepo.getRow(ctx.tx, viewer.userId, info.id);
        const logged = await trackingRepo.diaryCount(ctx.tx, viewer.userId, info.id);
        const change: Change = { status: 'completed' };
        if (body.rating !== undefined) change.rating = body.rating;
        if (body.liked !== undefined) change.liked = body.liked;
        await applyChange(ctx, info, change);
        const after = await trackingRepo.getRow(ctx.tx, viewer.userId, info.id);
        const row = await repo.insert(ctx.tx, {
          userId: viewer.userId,
          mediaId: info.id,
          consumedOn,
          isRepeat: body.isRepeat ?? (before?.status === 'completed' || logged > 0),
          rating: after?.rating ?? null,
          liked: after?.liked ?? false,
          note: body.note ?? null,
        });
        await trackingRepo.refreshFromDiary(ctx.tx, viewer.userId, info.id);
        // Logging something watched long ago (filling in a history) is not news.
        if (consumedOn >= isoDate(new Date(Date.now() - ACTIVITY_BACKFILL_DAYS * 86_400_000))) {
          await activityRepository.logged(ctx.tx, viewer.userId, row.id, info.id);
        }
        return { row, state: await tracking.stateOf(ctx.tx, viewer.userId, info) };
      });
      return {
        entry: toEntry(created.row, await summaryOf(created.row.media_id), true),
        state: created.state,
      };
    },

    /** Edits the entry itself; your current rating and like are changed on the work. */
    async update(viewer: Viewer, id: string, body: DiaryUpdateBody): Promise<DiaryEntry> {
      if (body.consumedOn !== undefined) assertPlausibleDate(body.consumedOn);
      const row = await tracking.run(viewer.userId, async (ctx) => {
        const existing = await ownEntry(ctx.tx, viewer, id);
        await ctx.stats.touch([existing.media_id]);
        const updated = await repo.update(ctx.tx, id, body);
        if (body.consumedOn !== undefined && body.consumedOn !== existing.consumed_on) {
          await trackingRepo.refreshFromDiary(ctx.tx, viewer.userId, existing.media_id);
        }
        return updated;
      });
      return toEntry(row, await summaryOf(row.media_id), true);
    },

    /** Deletes the entry. The work stays marked as watched; only the history goes. */
    async remove(viewer: Viewer, id: string): Promise<void> {
      await tracking.run(viewer.userId, async (ctx) => {
        const existing = await ownEntry(ctx.tx, viewer, id);
        await ctx.stats.touch([existing.media_id]);
        await repo.delete(ctx.tx, id);
        await activityRepository.unlogged(ctx.tx, id);
        await trackingRepo.refreshFromDiary(ctx.tx, viewer.userId, existing.media_id);
      });
    },

    /** A user's diary as the viewer may see it (ratings and likes only if those are visible too). */
    async list(
      viewer: Viewer | null,
      username: string,
      query: { kind?: MediaKind; year?: number; limit: number; cursor?: string },
    ): Promise<Page<DiaryEntry>> {
      const { owner, view } = await social.sectionOwner(viewer?.userId ?? null, username, 'diary');
      const after = query.cursor
        ? decodeCursor(query.cursor, ['on', 'id'], (c) => {
            if (typeof c.on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.on))
              throw new Error('on');
            if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
            return { on: c.on, id: c.id };
          })
        : null;
      const rows = await repo.page(db, owner.id, {
        kind: query.kind,
        year: query.year,
        after,
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => ({ on: row.consumed_on, id: row.id }),
      );
      const summaries = new Map(
        (await media.summariesByIds([...new Set(page.items.map((row) => row.media_id))])).map(
          (item) => [item.id, item],
        ),
      );
      return {
        items: page.items.flatMap((row) => {
          const summary = summaries.get(row.media_id);
          return summary ? [toEntry(row, summary, view.ratings)] : [];
        }),
        nextCursor: page.nextCursor,
      };
    },
  };
}

export type DiaryService = ReturnType<typeof createDiaryService>;
