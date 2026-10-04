import {
  IMPORT_UNMATCHED_SHOWN,
  IMPORTS_PER_DAY,
  ImportErrorCode,
  TrackingErrorCode,
  type ImportItem,
  type ImportProgress,
  type ImportStartBody,
  type ImportState,
} from '@rewatch/contracts';
import type { Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { JobName, type JobQueue } from '../../jobs/types';
import { AppError, notFound } from '../../lib/errors';
import type { Viewer } from '../auth/types';
import type { BacklogService } from '../backlog/service';
import type { CatalogImportService } from '../catalog-import/service';
import { ProviderError } from '../catalog-import/types';
import { diaryRepository } from '../diary/repository';
import { reviewsRepository } from '../reviews/repository';
import { applyChange, type Change } from '../tracking/engine';
import { trackingRepository } from '../tracking/repository';
import type { TrackingService } from '../tracking/service';
import { pickCandidate } from './match';
import { importsRepository as repo, type ImportRow, type ItemRow } from './repository';

export interface ImportsServiceDeps {
  db: Database;
  jobs: JobQueue;
  tracking: TrackingService;
  backlog: BacklogService;
  catalogImport: CatalogImportService;
  log?: { warn(obj: object, msg: string): void };
}

/** A worker holds an import this long without renewing it; it renews before each film. */
const LEASE_SECONDS = 120;
/** A slice of work ends after this long, and the import goes to the back of the queue. */
const SLICE_MS = 4 * 60_000;
const BATCH = 20;
/** A film is given up on after this many tries that ended in a provider outage. */
const MAX_ATTEMPTS = 3;
const KEEP_FINISHED_DAYS = 90;
const GIVE_UP_AFTER_DAYS = 3;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const EARLIEST_DATE = '1900-01-01';

type Outcome =
  | { state: 'done'; mediaId: string; reason: string | null; added: boolean }
  | { state: 'not_found' | 'failed'; mediaId: null; reason: string; added: false };

const progressOf = (row: ImportRow): ImportProgress => ({
  id: row.id,
  source: row.source,
  status: row.status,
  total: row.total,
  processed: row.processed,
  imported: row.imported,
  added: row.added,
  notFound: row.not_found,
  failed: row.failed,
  createdAt: row.created_at,
  finishedAt: row.finished_at,
});

/** The person an import runs for: it needs only their id, not a session. */
const asUser = (userId: string): Viewer => ({
  userId,
  username: '',
  role: 'user',
  status: 'active',
  emailVerified: true,
  sessionId: 'import',
  via: 'bearer',
});

export function createImportsService({
  db,
  jobs,
  tracking,
  backlog,
  catalogImport,
  log,
}: ImportsServiceDeps) {
  /**
   * Puts what the export says about a film on the person's account, without disturbing what is
   * already there: an existing rating stays, a viewing on a day already logged is not logged
   * twice. Nothing is announced to followers (a history is not news). Returns a note when part
   * of it could not be applied.
   */
  async function apply(userId: string, mediaId: string, item: ImportItem): Promise<string | null> {
    const tomorrow = isoDate(new Date(Date.now() + 86_400_000));
    const entries = (item.entries ?? []).filter(
      (entry) => entry.date >= EARLIEST_DATE && entry.date <= tomorrow,
    );
    const seen = item.watched === true || item.rating !== undefined || entries.length > 0;
    const before = await tracking.run(userId, async (ctx) => {
      const info = await tracking.infoOf(ctx.tx, mediaId);
      await ctx.stats.touch([info.id]);
      const row = await trackingRepository.getRow(ctx.tx, userId, info.id);
      const change: Change = {};
      if (seen && row?.status !== 'completed') change.status = 'completed';
      if (item.rating !== undefined && (row?.rating ?? null) === null) change.rating = item.rating;
      if (item.liked && !row?.liked) change.liked = true;
      if (Object.keys(change).length > 0) await applyChange(ctx, info, change);

      let logged = false;
      for (const entry of entries) {
        if (await diaryRepository.existsOn(ctx.tx, userId, info.id, entry.date)) continue;
        await diaryRepository.insert(ctx.tx, {
          userId,
          mediaId: info.id,
          consumedOn: entry.date,
          isRepeat: entry.rewatch ?? false,
          rating: entry.rating ?? null,
          liked: false,
          note: entry.note ?? null,
          source: 'import',
        });
        logged = true;
      }
      if (logged) await trackingRepository.refreshFromDiary(ctx.tx, userId, info.id);

      if (item.review && !(await reviewsRepository.findMine(ctx.tx, userId, info.id))) {
        await reviewsRepository.insert(ctx.tx, {
          userId,
          mediaId: info.id,
          diaryEntryId: await reviewsRepository.latestDiaryEntry(ctx.tx, userId, info.id),
          body: item.review,
          rating: await reviewsRepository.currentRating(ctx.tx, userId, info.id),
          containsSpoilers: false,
          spoilerThroughMediaId: null,
        });
        await reviewsRepository.adjustReviewCount(ctx.tx, info.id, 1);
      }
      return row;
    });

    if (item.watchlist && !seen && before?.status !== 'completed') {
      try {
        await backlog.add(asUser(userId), { mediaId });
      } catch (error) {
        if (error instanceof AppError && error.code === TrackingErrorCode.BacklogFull) {
          return 'backlog_full';
        }
        throw error;
      }
    }
    return null;
  }

  /** The work a film is: one already in the catalog, or one found in the wider catalog and added. */
  async function resolve(
    item: ItemRow,
  ): Promise<{ mediaId: string; added: boolean } | { reason: string }> {
    const local = await repo.findFilm(db, item.name, item.year);
    if (local) return { mediaId: local, added: false };

    const wanted = { name: item.name, year: item.year };
    // A year narrows the provider's search; if that finds nothing the year may be the odd one out.
    let found =
      item.year === null
        ? null
        : pickCandidate(wanted, await catalogImport.findFilms(item.name, item.year));
    if (!found) found = pickCandidate(wanted, await catalogImport.findFilms(item.name));
    if (!found) return { reason: 'not_found' };

    const outcome = await catalogImport.importFromProvider(
      found.provider,
      'film',
      found.externalId,
    );
    if (outcome.status !== 'imported') return { reason: 'not_found' };
    return { mediaId: outcome.mediaId, added: outcome.created };
  }

  async function process(imp: ImportRow, item: ItemRow): Promise<Outcome> {
    let resolved: Awaited<ReturnType<typeof resolve>>;
    try {
      resolved = await resolve(item);
    } catch (error) {
      if (error instanceof ProviderError && !error.retryable) {
        return { state: 'not_found', mediaId: null, reason: 'not_found', added: false };
      }
      throw error;
    }
    if ('reason' in resolved) {
      return { state: 'not_found', mediaId: null, reason: resolved.reason, added: false };
    }
    try {
      const note = await apply(imp.user_id, resolved.mediaId, item.payload);
      return { state: 'done', mediaId: resolved.mediaId, reason: note, added: resolved.added };
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 404) {
        // Found, but it cannot be tracked (an adult work, or one merged away since).
        return { state: 'not_found', mediaId: null, reason: 'not_trackable', added: false };
      }
      log?.warn({ err: error, importId: imp.id, film: item.name }, 'a film could not be imported');
      return { state: 'failed', mediaId: null, reason: 'error', added: false };
    }
  }

  /** The person's latest import and the films it left out. */
  async function latestOf(viewer: Viewer): Promise<ImportState> {
    const row = await repo.latest(db, viewer.userId);
    if (!row) return { import: null, unmatched: [] };
    const unmatched = await repo.unmatched(db, row.id, IMPORT_UNMATCHED_SHOWN);
    return {
      import: progressOf(row),
      unmatched: unmatched.map((film) => ({
        name: film.name,
        year: film.year,
        reason: film.reason ?? 'not_found',
      })),
    };
  }

  return {
    /** Starts an import of the person's: queued now, worked through by the worker. */
    async start(viewer: Viewer, body: ImportStartBody): Promise<ImportProgress> {
      if (await repo.open(db, viewer.userId)) throw alreadyRunning();
      if ((await repo.startedSince(db, viewer.userId, 24)) >= IMPORTS_PER_DAY) {
        throw new AppError(
          429,
          ImportErrorCode.TooManyImports,
          `You have started ${IMPORTS_PER_DAY} imports today. Try again tomorrow.`,
          { retryAfterSeconds: 3600 },
        );
      }
      try {
        const row = await db.transaction(async (tx) => {
          const created = await repo.insert(tx, {
            userId: viewer.userId,
            source: body.source,
            total: body.items.length,
          });
          await repo.insertItems(tx, created.id, body.items as ImportItem[]);
          await jobs.send(JobName.ImportRun, { importId: created.id }, { tx });
          return created;
        });
        return progressOf(row);
      } catch (error) {
        if (isUniqueViolation(error, 'imports_open_key')) throw alreadyRunning();
        throw error;
      }
    },

    latest: latestOf,

    /** Stops an import of the person's; what was done stays done. */
    async cancel(viewer: Viewer, id: string): Promise<ImportState> {
      if (!(await repo.cancel(db, viewer.userId, id))) throw notFound('No such import');
      return latestOf(viewer);
    },

    /**
     * The `import.run` job: works through the pending films for a while, then hands the import
     * back to the queue so others get a turn. A provider outage ends the slice with an error, and
     * the queue tries again later; what was finished is not repeated.
     */
    async runJob(job: { importId: string }): Promise<void> {
      const imp = await repo.claim(db, job.importId, LEASE_SECONDS);
      if (!imp) return; // finished, cancelled, or another worker has it
      const began = Date.now();
      try {
        for (;;) {
          const items = await repo.nextItems(db, imp.id, BATCH, MAX_ATTEMPTS);
          if (items.length === 0) {
            await repo.finish(db, imp.id, 'done');
            return;
          }
          for (const item of items) {
            if (!(await repo.renew(db, imp.id, LEASE_SECONDS))) return; // cancelled
            try {
              const outcome = await process(imp, item);
              await repo.settle(db, { id: item.id, importId: imp.id }, outcome);
            } catch (error) {
              if (!(error instanceof ProviderError)) throw error;
              // The provider is down: count the try, and stop here rather than hammer it.
              if ((await repo.countAttempt(db, item.id)) >= MAX_ATTEMPTS) {
                await repo.settle(
                  db,
                  { id: item.id, importId: imp.id },
                  { state: 'failed', mediaId: null, reason: 'unavailable', added: false },
                );
              }
              throw error;
            }
          }
          if (Date.now() - began > SLICE_MS) {
            await repo.release(db, imp.id);
            await jobs.send(JobName.ImportRun, { importId: imp.id });
            return;
          }
        }
      } catch (error) {
        await repo.release(db, imp.id).catch(() => {});
        throw error;
      }
    },

    /** Nightly: forgets old finished imports and closes ones that were abandoned. */
    async maintain(): Promise<{ purged: number; closed: number }> {
      return {
        purged: await repo.prune(db, KEEP_FINISHED_DAYS),
        closed: await repo.failStale(db, GIVE_UP_AFTER_DAYS),
      };
    },
  };
}

const alreadyRunning = () =>
  new AppError(
    409,
    ImportErrorCode.AlreadyRunning,
    'You already have an import running. Let it finish, or cancel it first.',
  );

export type ImportsService = ReturnType<typeof createImportsService>;
