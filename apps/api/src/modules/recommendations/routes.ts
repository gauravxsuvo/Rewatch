import {
  hiddenPicksQuerySchema,
  hiddenPicksSchema,
  recommendationFeedbackBodySchema,
  recommendationFeedbackSchema,
  recommendationParamsSchema,
  recommendationQuerySchema,
  recommendationsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['recommendations'];
/** Picks are worked out when asked for (several queries): kinder limits. */
const workLimit = { max: 60, timeWindow: 60_000 };
/** Feedback is one row. */
const writeLimit = { max: 240, timeWindow: 60_000 };

export const recommendationsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { recommendations } = app.services;

  app.get(
    '/me/recommendations',
    {
      schema: {
        tags,
        summary:
          'Films, series, anime and albums picked for you, each with the reasons behind it; works you have watched, rated, queued or hidden never appear. Below five titles it is what is well rated',
        querystring: recommendationQuerySchema,
        response: { 200: recommendationsSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: workLimit },
    },
    async (request) => recommendations.list(viewerOf(request), request.query),
  );

  app.get(
    '/me/recommendations/hidden',
    {
      schema: {
        tags,
        summary: 'What you hid from your picks (not now, not for me, seen it), the latest first',
        querystring: hiddenPicksQuerySchema,
        response: { 200: hiddenPicksSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: workLimit },
    },
    async (request) => recommendations.hidden(viewerOf(request), request.query.limit),
  );

  app.put(
    '/me/recommendations/:mediaId/feedback',
    {
      schema: {
        tags,
        summary:
          'Hide a work from your picks for good: not now (`dismissed`), not for me (`not_interested`) or seen it (`already_seen`). Saying it again changes the answer',
        params: recommendationParamsSchema,
        body: recommendationFeedbackBodySchema,
        response: { 200: recommendationFeedbackSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: writeLimit },
    },
    async (request) =>
      recommendations.setFeedback(viewerOf(request), request.params.mediaId, request.body.feedback),
  );

  app.delete(
    '/me/recommendations/:mediaId/feedback',
    {
      schema: {
        tags,
        summary: 'Bring a hidden work back into your picks (idempotent)',
        params: recommendationParamsSchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth(),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      await recommendations.clearFeedback(viewerOf(request), request.params.mediaId);
      return reply.status(204).send(null);
    },
  );
};
