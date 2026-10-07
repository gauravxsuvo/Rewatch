import {
  CATALOG_REQUESTS_OPEN_MAX,
  CATALOG_REQUESTS_PER_HOUR,
  CatalogRequestErrorCode,
  LOOKUP_SCOPES,
  type CatalogImportBody,
  type CatalogLookup,
  type CatalogProvider,
  type CatalogRequest,
  type ImportableKind,
  type LookupScope,
  type MediaAddress,
} from '@rewatch/contracts';
import type { Database } from '../../db/client';
import { JobName, type JobQueue } from '../../jobs/types';
import { AppError, notFound } from '../../lib/errors';
import { auditRepository } from '../audit/repository';
import type { RequestContext, Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import { createCatalogImporter, type ImportResult } from './importer';
import { createProviderLookup } from './lookup';
import { FixtureProvider } from './providers/fixture';
import type { ProviderRegistry } from './registry';
import { catalogImportRepository, type RequestRow } from './repository';
import { ProviderError, type ProviderHit } from './types';

/** Works are re-fetched from their providers this often. */
export const REFRESH_AFTER_DAYS = 30;
const REFRESH_BATCH = 200;
const FETCH_LOG_RETENTION_DAYS = 7;
/** Requests nobody finished within this many hours failed (the job gave up, or the worker was away). */
const REQUEST_TIMEOUT_HOURS = 24;
const REQUEST_RETENTION_DAYS = 90;

/** The namespace under which a provider identifies a top-level work of a kind. */
export function providerNamespace(provider: CatalogProvider, kind: ImportableKind): string {
  switch (provider) {
    case 'tmdb':
      return kind === 'film' ? 'tmdb:movie' : 'tmdb:tv';
    case 'anilist':
      return 'anilist';
    case 'musicbrainz':
      return 'musicbrainz:release-group';
    case 'fixture':
      return `fixture:${kind}`;
  }
}

export type ImportOutcome =
  ({ status: 'imported' } & ImportResult) | { status: 'skipped'; reason: string };

export interface CatalogServiceDeps {
  db: Database;
  jobs: JobQueue;
  providers: ProviderRegistry;
  media: MediaService;
  log?: { warn(obj: object, msg: string): void };
}

export function createCatalogImportService({
  db,
  jobs,
  providers,
  media,
  log,
}: CatalogServiceDeps) {
  const importer = createCatalogImporter({ db });
  const lookup = createProviderLookup(providers, { log });

  /** Where a work lives on the web, for the works that exist (adult and merged-away ones do not). */
  async function addressesOf(ids: string[]): Promise<Map<string, MediaAddress>> {
    const summaries = await media.summariesByIds([...new Set(ids)]);
    return new Map(summaries.map((summary) => [summary.id, summary.address]));
  }

  async function present(row: RequestRow): Promise<CatalogRequest> {
    if (row.status === 'queued') {
      return { id: row.id, status: 'queued', address: null, reason: null };
    }
    if (row.status === 'imported' && row.media_id) {
      const address = (await addressesOf([row.media_id])).get(row.media_id) ?? null;
      if (address) return { id: row.id, status: 'ready', address, reason: null };
    }
    return { id: row.id, status: 'failed', address: null, reason: row.reason ?? 'unavailable' };
  }

  function provider(id: CatalogProvider) {
    const found = providers.get(id);
    if (!found) throw new ProviderError(id, 'unsupported', 'provider is not enabled');
    return found;
  }

  /**
   * Fetches a work from a provider and imports it. Permanent failures (unknown
   * id, unsupported kind, unusable response) are reported as skipped; transient
   * ones throw so the job is retried with backoff.
   */
  async function importFromProvider(
    providerId: CatalogProvider,
    kind: ImportableKind,
    externalId: string,
  ): Promise<ImportOutcome> {
    try {
      const source = provider(providerId);
      if (!source.kinds.includes(kind)) {
        throw new ProviderError(providerId, 'unsupported', `cannot import ${kind}`);
      }
      const item = await source.fetchMedia(kind, externalId);
      return { status: 'imported', ...(await importer.importMedia(item, providerId)) };
    } catch (error) {
      if (error instanceof ProviderError && !error.retryable) {
        log?.warn({ provider: providerId, kind, externalId, reason: error.reason }, error.message);
        return { status: 'skipped', reason: error.reason };
      }
      throw error;
    }
  }

  return {
    importer,

    enabledProviders(): CatalogProvider[] {
      return [...providers.keys()];
    },

    importFromProvider,

    /**
     * What the film database has under a name, for matching an import to works (a year narrows
     * it where the provider can). Empty when no provider that knows films is switched on; a
     * provider that is down throws, so the caller can try again later.
     */
    async findFilms(
      name: string,
      year?: number,
    ): Promise<Array<ProviderHit & { provider: CatalogProvider }>> {
      for (const id of ['tmdb', 'fixture'] as const) {
        const source = providers.get(id);
        if (!source?.kinds.includes('film')) continue;
        const hits = await source.search(
          'film',
          name,
          10,
          year === undefined ? undefined : { year },
        );
        return hits.map((hit) => ({ ...hit, provider: id }));
      }
      return [];
    },

    /**
     * What the enabled providers have under a name, with the works that are already
     * in the catalog marked by their address. A scope is a kind of work, songs or artists; a song
     * or an artist's record is a candidate for the album it brings in.
     */
    async lookup(query: { q: string; kind: LookupScope | 'all' }): Promise<CatalogLookup> {
      const scopes = query.kind === 'all' ? LOOKUP_SCOPES : [query.kind];
      const results = await Promise.all(scopes.map((scope) => lookup(scope, query.q)));
      // With every scope at once each keeps its best few, so the answer stays short.
      const hits = results.flatMap((result) =>
        scopes.length > 1 ? result.hits.slice(0, 8) : result.hits,
      );
      const unavailable = [...new Set(results.flatMap((result) => result.unavailable))];
      const refs = hits.map((hit) => ({
        namespace: providerNamespace(hit.provider, hit.kind),
        id: hit.externalId,
      }));
      const held = await catalogImportRepository.worksByExternalIds(db, refs);
      const addresses = await addressesOf([...held.values()]);
      return {
        items: hits.map((hit) => {
          const mediaId = held.get(
            `${providerNamespace(hit.provider, hit.kind)}:${hit.externalId}`,
          );
          return {
            provider: hit.provider,
            kind: hit.kind,
            match: hit.match,
            externalId: hit.externalId,
            title: hit.title,
            year: hit.year,
            posterUrl: hit.posterUrl,
            byline: hit.byline,
            overview: hit.overview,
            inCatalog: (mediaId && addresses.get(mediaId)) || null,
          };
        }),
        unavailable,
      };
    },

    /**
     * A person asks for a work found at a provider to be added (import on miss).
     * Answered at once when it is already here; otherwise one open request per
     * thing however many people ask, within the person's hourly allowance and the
     * ceiling on open requests, and the import is queued in the same transaction.
     */
    async request(
      viewer: Viewer,
      body: CatalogImportBody,
    ): Promise<{ request: CatalogRequest; accepted: boolean }> {
      const source = providers.get(body.provider);
      if (!source || !source.kinds.includes(body.kind)) {
        throw new AppError(
          400,
          CatalogRequestErrorCode.ProviderDisabled,
          `${body.provider} is not available for ${body.kind}s here`,
        );
      }
      const ref = { namespace: providerNamespace(body.provider, body.kind), id: body.externalId };
      const there = (await catalogImportRepository.worksByExternalIds(db, [ref])).get(
        `${ref.namespace}:${ref.id}`,
      );
      if (there) {
        const address = (await addressesOf([there])).get(there) ?? null;
        if (address) {
          return { request: { id: null, status: 'ready', address, reason: null }, accepted: false };
        }
      }

      const thing = {
        provider: body.provider,
        kind: body.kind,
        externalId: body.externalId,
      };
      const row = await db.transaction(async (tx) => {
        await catalogImportRepository.lockRequester(tx, viewer.userId);
        const used = await catalogImportRepository.requestsSince(tx, viewer.userId, 3600);
        if (used >= CATALOG_REQUESTS_PER_HOUR) {
          throw new AppError(
            429,
            CatalogRequestErrorCode.TooManyRequests,
            'You have asked for a lot of works this hour. Try again a little later.',
            { retryAfterSeconds: 3600 },
          );
        }
        await catalogImportRepository.lockThing(tx, thing);
        // Asking twice follows the first request; it costs nothing more.
        const own = await catalogImportRepository.findOpenRequest(tx, thing, viewer.userId);
        if (own) return own;
        // The first person to ask queues the import; the others share its outcome.
        const queued = await catalogImportRepository.findOpenRequest(tx, thing);
        if (
          !queued &&
          (await catalogImportRepository.openThingCount(tx)) >= CATALOG_REQUESTS_OPEN_MAX
        ) {
          throw new AppError(
            503,
            CatalogRequestErrorCode.Busy,
            'Rewatch is busy adding works. Try again in a few minutes.',
          );
        }
        const inserted = await catalogImportRepository.insertRequest(tx, {
          userId: viewer.userId,
          ...thing,
        });
        if (!queued) await jobs.send(JobName.CatalogImport, body, { tx });
        return inserted;
      });
      return { request: await present(row), accepted: true };
    },

    /** Where a person's request stands (theirs only; anybody else's is a 404). */
    async requestStatus(viewer: Viewer, id: string): Promise<CatalogRequest> {
      const row = await catalogImportRepository.findRequest(db, id, viewer.userId);
      if (!row) throw notFound('No such request');
      return present(row);
    },

    /**
     * The `catalog.import` job: imports, then closes the open requests for the work
     * (whoever asked) with what happened. A transient failure throws and is retried.
     */
    async runImportJob(job: CatalogImportBody): Promise<void> {
      const outcome = await importFromProvider(job.provider, job.kind, job.externalId);
      await catalogImportRepository.finishRequests(
        db,
        { provider: job.provider, kind: job.kind, externalId: job.externalId },
        outcome.status === 'imported'
          ? { status: 'imported', mediaId: outcome.mediaId }
          : { status: 'skipped', reason: outcome.reason },
      );
    },

    /** Moderator request (API): validated now, imported by the worker. */
    async requestImport(viewer: Viewer, body: CatalogImportBody, ctx: RequestContext) {
      const source = providers.get(body.provider);
      if (!source) {
        throw new AppError(
          400,
          'provider_disabled',
          `The ${body.provider} provider is not enabled`,
        );
      }
      if (!source.kinds.includes(body.kind)) {
        throw new AppError(
          400,
          'unsupported_kind',
          `${body.provider} cannot import a ${body.kind}`,
        );
      }
      await db.transaction(async (tx) => {
        await jobs.send(JobName.CatalogImport, body, { tx });
        await auditRepository.record(tx, {
          action: 'catalog.import_requested',
          actorId: viewer.userId,
          ip: ctx.ip,
          metadata: { ...body },
        });
      });
    },

    /**
     * Loads the curated fixture catalog through the importer (`npm run db:seed`).
     * A second pass links relations whose target came later in the list.
     */
    async seedFixtures(fixtures = new FixtureProvider()): Promise<{
      works: number;
      created: number;
    }> {
      let created = 0;
      const retry: Array<{ kind: ImportableKind; externalId: string }> = [];
      for (const entry of fixtures.entries()) {
        const result = await importer.importMedia(
          await fixtures.fetchMedia(entry.kind, entry.externalId),
          'fixture',
        );
        if (result.created) created += 1;
        if (result.unresolvedRelations > 0) retry.push(entry);
      }
      for (const entry of retry) {
        await importer.importMedia(
          await fixtures.fetchMedia(entry.kind, entry.externalId),
          'fixture',
        );
      }
      return { works: fixtures.entries().length, created };
    },

    /** Scheduled: re-imports stale works from network providers; prunes the fetch log. */
    async refreshStale(): Promise<number> {
      const namespaces = new Map<string, { provider: CatalogProvider; kind: ImportableKind }>();
      for (const [id, source] of providers) {
        if (id === 'fixture') continue; // static data: nothing to refresh
        for (const kind of source.kinds)
          namespaces.set(providerNamespace(id, kind), { provider: id, kind });
      }
      const stale = await catalogImportRepository.staleWorks(
        db,
        [...namespaces.keys()],
        REFRESH_AFTER_DAYS,
        REFRESH_BATCH,
      );
      for (const work of stale) {
        const target = namespaces.get(work.namespace)!;
        await jobs.send(JobName.CatalogImport, {
          provider: target.provider,
          kind: work.kind as ImportableKind,
          externalId: work.externalId,
        });
      }
      await catalogImportRepository.pruneFetches(db, FETCH_LOG_RETENTION_DAYS);
      await catalogImportRepository.failStaleRequests(db, REQUEST_TIMEOUT_HOURS);
      await catalogImportRepository.pruneRequests(db, REQUEST_RETENTION_DAYS);
      return stale.length;
    },
  };
}

export type CatalogImportService = ReturnType<typeof createCatalogImportService>;
