import {
  activityPageSchema,
  activityParamsSchema,
  activityQuerySchema,
  likeResultSchema,
  usernameParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['activity'];
const likeLimit = { max: 600, timeWindow: 15 * 60_000 };

export const activityRoutes: FastifyPluginAsyncZod = async (app) => {
  const { activity } = app.services;

  app.get(
    '/feed',
    {
      schema: {
        tags,
        summary:
          'What the people you follow have been doing, newest first (muted and blocked people, and anything their settings or the subject hide, are left out)',
        querystring: activityQuerySchema,
        response: { 200: activityPageSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => activity.feed(viewerOf(request), request.query),
  );

  app.get(
    '/users/:username/activity',
    {
      schema: {
        tags,
        summary:
          "One person's activity, newest first (404 if their profile or activity is not open to you)",
        params: usernameParamsSchema,
        querystring: activityQuerySchema,
        response: { 200: activityPageSchema },
      },
    },
    async (request) => activity.forUser(request.viewer, request.params.username, request.query),
  );

  app.post(
    '/activities/:id/like',
    {
      schema: {
        tags,
        summary: 'Like an activity (idempotent; not your own)',
        params: activityParamsSchema,
        response: { 200: likeResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => activity.like(viewerOf(request), request.params.id),
  );

  app.delete(
    '/activities/:id/like',
    {
      schema: {
        tags,
        summary: 'Remove your like (idempotent)',
        params: activityParamsSchema,
        response: { 200: likeResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => activity.unlike(viewerOf(request), request.params.id),
  );
};
