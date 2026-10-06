import { randomUUID } from 'node:crypto';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyServerOptions,
  type RouteOptions,
} from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { AppConfig } from './config/env';
import type { DatabaseHandle } from './db/client';
import type { JobQueue } from './jobs/types';
import { createEmailSender, type EmailSender } from './lib/email/sender';
import type { ObjectStorage } from './lib/storage';
import { clientIpOf } from './lib/client-ip';
import { unsupportedMediaType } from './lib/errors';
import { sanitizeRequestId } from './lib/ids';
import { authRoutes } from './modules/auth/routes';
import { backlogRoutes } from './modules/backlog/routes';
import { importsRoutes } from './modules/imports/routes';
import { commentRoutes } from './modules/comments/routes';
import { discussionRoutes } from './modules/discussions/routes';
import { activityRoutes } from './modules/activity/routes';
import { listRoutes } from './modules/lists/routes';
import { catalogAdminRoutes, catalogRoutes } from './modules/catalog-import/routes';
import { catalogMergeRoutes } from './modules/catalog-merge/routes';
import type { ProviderRegistry } from './modules/catalog-import/registry';
import { diaryRoutes } from './modules/diary/routes';
import { discoveryRoutes } from './modules/discovery/routes';
import { statisticsRoutes } from './modules/statistics/routes';
import { tasteRoutes } from './modules/taste/routes';
import { moodsRoutes } from './modules/moods/routes';
import { recommendationsRoutes } from './modules/recommendations/routes';
import { healthRoutes } from './modules/health/routes';
import { availabilityRoutes } from './modules/availability/routes';
import type { AvailabilitySources } from './modules/availability/service';
import { mediaRoutes } from './modules/media/routes';
import { moderationRoutes } from './modules/moderation/routes';
import { notificationRoutes } from './modules/notifications/routes';
import { peopleRoutes } from './modules/people/routes';
import { profilesRoutes } from './modules/profiles/routes';
import { reviewRoutes } from './modules/reviews/routes';
import { searchRoutes } from './modules/search/routes';
import { socialRoutes } from './modules/social/routes';
import { trackingRoutes } from './modules/tracking/routes';
import { usersRoutes } from './modules/users/routes';
import auth from './plugins/auth';
import errorHandler from './plugins/error-handler';
import rateLimit from './plugins/rate-limit';
import security from './plugins/security';
import { createServices, type Services } from './services';

export interface AppDependencies {
  config: AppConfig;
  database: DatabaseHandle;
  /** Where background jobs are enqueued (pg-boss in production, inline in tests). */
  jobs: JobQueue;
  /** Defaults to the driver selected by config (the API process rarely sends mail itself). */
  email?: EmailSender;
  /** Metadata providers; defaults to those enabled by config (tests inject fakes). */
  providers?: ProviderRegistry;
  /** Where films are streamed and albums heard; defaults to what the providers and config offer (tests inject fakes). */
  availabilitySources?: AvailabilitySources;
  /** Uploaded files; defaults to local disk (tests pass an in-memory store). */
  storage?: ObjectStorage;
  /** Override logger settings (tests pass `false`). */
  logger?: FastifyServerOptions['logger'];
  /** Registers additional routes under /v1 after the built-in modules (used by tests). */
  configure?: (v1: FastifyInstance) => Promise<void> | void;
  /** Called for every route as it is registered (tests audit the guards each one declares). */
  onRoute?: (route: RouteOptions) => void;
}

const BODY_LIMIT_BYTES = 512 * 1024;

export async function buildApp({
  config,
  database,
  jobs,
  email,
  providers,
  availabilitySources,
  storage,
  logger,
  configure,
  onRoute,
}: AppDependencies) {
  const app = Fastify({
    logger: logger ?? {
      level: config.logLevel,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          '*.password',
          '*.token',
        ],
        censor: '[redacted]',
      },
      ...(config.env === 'development'
        ? { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } } }
        : {}),
    },
    trustProxy:
      typeof config.trustProxy === 'number'
        ? (_address: string, hop: number) => hop < (config.trustProxy as number)
        : config.trustProxy,
    // The platform checks /v1/health every few seconds; two log lines each would bury everything else.
    logController: new LogController({
      disableRequestLogging: (request) => request.url === '/v1/health',
    }),
    bodyLimit: BODY_LIMIT_BYTES,
    requestIdHeader: false,
    genReqId: (request) => sanitizeRequestId(request.headers['x-request-id']) ?? randomUUID(),
    routerOptions: { ignoreTrailingSlash: true },
  }).withTypeProvider<ZodTypeProvider>();

  if (onRoute) app.addHook('onRoute', onRoute);

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  // Mutations accept JSON only: text/plain is a CORS "simple" content type that a
  // cross-site form could send without a preflight.
  app.removeContentTypeParser('text/plain');
  // A POST with nothing to send (sign out, follow, mute) can reach us as an empty chunked body
  // with no Content-Type, when a hop on the way does not know the length in advance. Fastify takes
  // that for a body of an unknown type and refuses it, which broke every such button at once. This
  // catch-all gets exactly the requests no other parser claims: it lets an empty body with no type
  // through, and refuses everything else (a type we do not parse, or bytes with no type) as before.
  app.addContentTypeParser('*', (request, payload, done) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      done(error ?? null, undefined);
    };
    if (request.headers['content-type'] !== undefined) {
      finish(unsupportedMediaType());
      return;
    }
    // A listener on 'data' keeps the stream flowing, so what follows the first byte is drained.
    payload.on('data', () => finish(unsupportedMediaType()));
    payload.on('end', () => finish());
    payload.on('error', (error) => finish(error));
  });

  const services: Services = createServices({
    db: database.db,
    config,
    jobs,
    email: email ?? createEmailSender(config.email, app.log),
    providers,
    availabilitySources,
    storage,
    log: app.log,
  });

  app.decorate('config', config);
  app.decorate('db', database.db);
  app.decorate('dbPool', database.pool);
  app.decorate('services', services);

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  await app.register(security, {
    allowedOrigins: config.webOrigins,
    isProduction: config.isProduction,
  });
  await app.register(rateLimit, {
    ...config.rateLimit,
    clientIp: (request) => clientIpOf(request, config.clientIp),
  });
  await app.register(errorHandler);
  await app.register(auth, {
    auth: services.auth,
    session: config.session,
    allowedOrigins: config.webOrigins,
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Rewatch API',
        description: 'REST API for Rewatch. See API.md for conventions.',
        version: config.version,
      },
      servers: [],
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/v1/docs', staticCSP: true });

  await app.register(
    async (v1) => {
      await v1.register(healthRoutes);
      await v1.register(authRoutes);
      await v1.register(usersRoutes);
      await v1.register(mediaRoutes);
      await v1.register(availabilityRoutes);
      await v1.register(peopleRoutes);
      await v1.register(searchRoutes);
      await v1.register(discoveryRoutes);
      await v1.register(statisticsRoutes);
      await v1.register(tasteRoutes);
      await v1.register(moodsRoutes);
      await v1.register(recommendationsRoutes);
      await v1.register(catalogAdminRoutes);
      await v1.register(catalogRoutes);
      await v1.register(catalogMergeRoutes);
      await v1.register(profilesRoutes);
      await v1.register(socialRoutes);
      await v1.register(trackingRoutes);
      await v1.register(diaryRoutes);
      await v1.register(backlogRoutes);
      await v1.register(importsRoutes);
      await v1.register(reviewRoutes);
      await v1.register(commentRoutes);
      await v1.register(discussionRoutes);
      await v1.register(listRoutes);
      await v1.register(activityRoutes);
      await v1.register(notificationRoutes);
      await v1.register(moderationRoutes);
      if (configure) await configure(v1);
    },
    { prefix: '/v1' },
  );

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
export type { FastifyInstance };
