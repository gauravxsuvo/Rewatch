import type { AppConfig } from './config/env';
import type { Database } from './db/client';
import { JobName, type JobHandlers, type JobQueue } from './jobs/types';
import type { EmailSender } from './lib/email/sender';
import { publicFileBase, setPublicFileBase, type ObjectStorage } from './lib/storage';
import { createObjectStorage } from './lib/storage-s3';
import { createActivityService } from './modules/activity/service';
import { createAuthMailer } from './modules/auth/mailer';
import { createBacklogService } from './modules/backlog/service';
import { createDiaryService } from './modules/diary/service';
import { createAuthService } from './modules/auth/service';
import {
  createAvailabilityService,
  createAvailabilitySources,
  type AvailabilitySources,
} from './modules/availability/service';
import { createMusicLinkResolver } from './modules/availability/music-links';
import { createSongLinkClient } from './modules/availability/songlink';
import { createSpotifyClient } from './modules/availability/spotify';
import { ProviderHttpClient } from './modules/catalog-import/http';
import { createProviderRegistry, type ProviderRegistry } from './modules/catalog-import/registry';
import { createCommentsService } from './modules/comments/service';
import { createDiscoveryService } from './modules/discovery/service';
import { createDiscussionsService } from './modules/discussions/service';
import { createCatalogImportService } from './modules/catalog-import/service';
import { createCatalogMergeService } from './modules/catalog-merge/service';
import { createImportsService } from './modules/imports/service';
import { createListsService } from './modules/lists/service';
import { createMediaService } from './modules/media/service';
import { createModerationMailer } from './modules/moderation/mailer';
import { createMoodsService } from './modules/moods/service';
import { createModerationService } from './modules/moderation/service';
import { createNotificationsService } from './modules/notifications/service';
import { createPeopleService } from './modules/people/service';
import { createProfilesService } from './modules/profiles/service';
import { createRecommendationsService } from './modules/recommendations/service';
import { createReviewsService } from './modules/reviews/service';
import { createSearchService } from './modules/search/service';
import { createSocialService } from './modules/social/service';
import { createStatisticsService } from './modules/statistics/service';
import { createTasteService } from './modules/taste/service';
import { createTrackingService } from './modules/tracking/service';
import { createUsersService } from './modules/users/service';

export interface ServiceDeps {
  db: Database;
  config: AppConfig;
  jobs: JobQueue;
  email: EmailSender;
  /** Metadata providers; defaults to those enabled by config (tests inject fakes). */
  providers?: ProviderRegistry;
  /** Where films are streamed and albums heard; defaults to what the providers and config offer. */
  availabilitySources?: AvailabilitySources;
  /** Uploaded files; defaults to the configured driver (tests use memory). */
  storage?: ObjectStorage;
  log?: { warn(obj: object, msg: string): void };
}

/**
 * Composition root for domain services, shared by the API and worker processes.
 * Modules call each other only through these services.
 */
export function createServices(deps: ServiceDeps) {
  // Every process that builds links to uploads (the API, the worker) agrees on where they live.
  setPublicFileBase(publicFileBase(deps.config.storage));
  const media = createMediaService({ db: deps.db });
  const people = createPeopleService({ db: deps.db, media });
  const social = createSocialService({ db: deps.db });
  const profiles = createProfilesService({
    db: deps.db,
    storage: deps.storage ?? createObjectStorage(deps.config.storage),
    social,
    media,
    people,
  });
  const tracking = createTrackingService({ db: deps.db, media, social, log: deps.log });
  const statistics = createStatisticsService({ db: deps.db, social, people });
  const taste = createTasteService({ db: deps.db, social, media, people, statistics });
  const moods = createMoodsService({ db: deps.db, media });
  const recommendations = createRecommendationsService({ db: deps.db, media, social, taste });
  const diary = createDiaryService({ db: deps.db, media, social, tracking });
  const backlog = createBacklogService({ db: deps.db, media, social, tracking });
  const reviews = createReviewsService({ db: deps.db, media, social, tracking });
  const lists = createListsService({ db: deps.db, media, people, social, tracking });
  const discussions = createDiscussionsService({ db: deps.db, media, social, tracking });
  const comments = createCommentsService({ db: deps.db, reviews, lists, discussions });
  const search = createSearchService({ db: deps.db, media, lists, social });
  const discovery = createDiscoveryService({ db: deps.db, media, lists, social });
  const activity = createActivityService({
    db: deps.db,
    media,
    social,
    profiles,
    tracking,
    diary,
    reviews,
    lists,
  });
  const notifications = createNotificationsService({ db: deps.db, media, social });
  const moderation = createModerationService({
    db: deps.db,
    jobs: deps.jobs,
    reviews,
    lists,
    comments,
    discussions,
    profiles,
    tracking,
  });
  const auth = createAuthService({ ...deps, identity: profiles.identity });
  const authMailer = createAuthMailer(deps);
  const moderationMailer = createModerationMailer(deps);
  const users = createUsersService({
    db: deps.db,
    auth,
    profiles,
    social,
    tracking,
    reviews,
    lists,
    activity,
    notifications,
    moderation,
    moods,
    discussions,
  });
  const providers = deps.providers ?? createProviderRegistry(deps.config.catalog, deps.db);
  const catalogImport = createCatalogImportService({
    db: deps.db,
    jobs: deps.jobs,
    providers,
    media,
    log: deps.log,
  });
  const availability = createAvailabilityService({
    db: deps.db,
    sources:
      deps.availabilitySources ??
      createAvailabilitySources(
        providers,
        deps.config.catalog.musicLinks
          ? createMusicLinkResolver({
              // The streaming service's free search finds its own page for an album or song.
              deezer: new ProviderHttpClient({
                provider: 'deezer',
                baseUrl: 'https://api.deezer.com',
                ratePerSecond: 5,
                burst: 5,
                timeoutMs: 6_000,
                retries: 1,
              }),
              spotify: deps.config.catalog.spotify
                ? createSpotifyClient(deps.config.catalog.spotify)
                : null,
              // The link lookup that knows every service needs a key (its keyless access is gone).
              songLink: deps.config.catalog.songLinkApiKey
                ? createSongLinkClient(
                    new ProviderHttpClient({
                      provider: 'songlink',
                      baseUrl: 'https://api.song.link',
                      secretParams: { key: deps.config.catalog.songLinkApiKey },
                      ratePerSecond: 1,
                      burst: 3,
                      timeoutMs: 8_000,
                      retries: 1,
                    }),
                  )
                : null,
            })
          : null,
      ),
  });
  const imports = createImportsService({
    db: deps.db,
    jobs: deps.jobs,
    tracking,
    backlog,
    catalogImport,
    log: deps.log,
  });
  const catalogMerge = createCatalogMergeService({
    db: deps.db,
    media,
    people,
    social,
    tracking,
    statistics,
    log: deps.log,
  });
  return {
    auth,
    users,
    authMailer,
    moderationMailer,
    moderation,
    media,
    availability,
    people,
    search,
    discovery,
    catalogImport,
    imports,
    catalogMerge,
    statistics,
    taste,
    moods,
    recommendations,
    social,
    profiles,
    tracking,
    diary,
    backlog,
    reviews,
    lists,
    comments,
    discussions,
    activity,
    notifications,
  };
}

export type Services = ReturnType<typeof createServices>;

export function createJobHandlers(services: Services): JobHandlers {
  return {
    [JobName.AuthMail]: (job) => services.authMailer.deliver(job),
    [JobName.ModerationMail]: (job) => services.moderationMailer.deliver(job),
    [JobName.AccountPurge]: async () => {
      await services.users.purgeDueAccounts();
    },
    [JobName.AuthCleanup]: async () => {
      await services.auth.cleanupExpired();
    },
    [JobName.CatalogImport]: async (job) => {
      await services.catalogImport.runImportJob(job);
    },
    [JobName.ImportRun]: async (job) => {
      await services.imports.runJob(job);
    },
    [JobName.CatalogRefresh]: async () => {
      await services.catalogImport.refreshStale();
      await services.availability.prune();
    },
    [JobName.SocialReconcile]: async () => {
      await services.social.reconcileStats();
    },
    [JobName.DiscoveryScores]: async () => {
      await services.discovery.refreshScores();
    },
    [JobName.TrackingReconcile]: async () => {
      await services.tracking.reconcile();
    },
    [JobName.StatisticsReconcile]: async () => {
      await services.statistics.reconcile();
    },
    [JobName.TasteRefresh]: async () => {
      await services.taste.refreshDue();
    },
    [JobName.TasteMaintain]: async () => {
      await services.taste.maintain();
    },
    [JobName.MoodsRefresh]: async () => {
      await services.moods.refresh();
    },
    [JobName.RecommendationsMaintain]: async () => {
      await services.recommendations.maintain();
    },
    [JobName.ConversationMaintain]: async () => {
      await services.reviews.maintain();
      await services.lists.maintain();
      await services.discussions.maintain();
      await services.activity.maintain();
      await services.notifications.maintain();
      await services.moderation.maintain();
      await services.imports.maintain();
    },
  };
}
