import {
  mediaIdParamsSchema,
  mediaProgressDetailSchema,
  mediaStateSchema,
  mediaStateUpdateBodySchema,
  mediaStatsSchema,
  progressResultSchema,
  progressUpdateBodySchema,
  ratingsPageSchema,
  ratingsQuerySchema,
  trackedMediaParamsSchema,
  usernameParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['tracking'];
/** Rating, liking and marking things watched is frequent; this is per client IP. */
const trackLimit = { max: 600, timeWindow: 15 * 60_000 };
const bulkLimit = { max: 60, timeWindow: 15 * 60_000 };

export const trackingRoutes: FastifyPluginAsyncZod = async (app) => {
  const { tracking } = app.services;

  app.get(
    '/me/media/:mediaId',
    {
      schema: {
        tags,
        summary: 'Your status, rating, like, backlog flag and progress for a work',
        params: trackedMediaParamsSchema,
        response: { 200: mediaStateSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => tracking.getState(viewerOf(request), request.params.mediaId),
  );

  app.put(
    '/me/media/:mediaId',
    {
      schema: {
        tags,
        summary:
          'Set status, rating and/or like (partial; null clears). Completing a series marks its episodes watched',
        params: trackedMediaParamsSchema,
        body: mediaStateUpdateBodySchema,
        response: { 200: mediaStateSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: trackLimit },
    },
    async (request) =>
      tracking.updateState(viewerOf(request), request.params.mediaId, request.body),
  );

  app.delete(
    '/me/media/:mediaId',
    {
      schema: {
        tags,
        summary: 'Clear status, rating and like (diary and backlog are kept)',
        params: trackedMediaParamsSchema,
        response: { 200: mediaStateSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: trackLimit },
    },
    async (request) => tracking.clearState(viewerOf(request), request.params.mediaId),
  );

  app.get(
    '/me/media/:mediaId/progress',
    {
      schema: {
        tags,
        summary: 'Episodes watched in a series or season, with progress per child',
        params: trackedMediaParamsSchema,
        response: { 200: mediaProgressDetailSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => tracking.getProgress(viewerOf(request), request.params.mediaId),
  );

  app.post(
    '/me/media/:mediaId/progress',
    {
      schema: {
        tags,
        summary: 'Mark a series or season watched (all, or through an episode) or clear it',
        params: trackedMediaParamsSchema,
        body: progressUpdateBodySchema,
        response: { 200: progressResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: bulkLimit },
    },
    async (request) =>
      tracking.updateProgress(viewerOf(request), request.params.mediaId, request.body),
  );

  app.get(
    '/media/:id/stats',
    {
      schema: {
        tags,
        summary: 'Rating average and histogram, and how many people completed, queued or liked it',
        params: mediaIdParamsSchema,
        response: { 200: mediaStatsSchema },
      },
    },
    async (request) => tracking.stats(request.params.id),
  );

  app.get(
    '/users/:username/ratings',
    {
      schema: {
        tags,
        summary: "A user's rated works (honours their ratings privacy)",
        params: usernameParamsSchema,
        querystring: ratingsQuerySchema,
        response: { 200: ratingsPageSchema },
      },
    },
    async (request) => {
      const { limit, cursor, kind, sort } = request.query;
      return tracking.ratings(request.viewer, request.params.username, {
        limit,
        cursor,
        kind,
        sort,
      });
    },
  );
};
