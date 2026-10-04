import { statsQuerySchema, statsSchema, usernameParamsSchema } from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

/** Statistics are precomputed rows, so reading them is cheap; this is per client IP. */
const readLimit = { max: 120, timeWindow: 60_000 };

export const statisticsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { statistics } = app.services;

  app.get(
    '/users/:username/stats',
    {
      schema: {
        tags: ['statistics'],
        summary:
          "A person's statistics for all time or one year: totals, hours, ratings, trends and top lists. Follows their diary setting (404 without access); rating figures need the ratings setting",
        params: usernameParamsSchema,
        querystring: statsQuerySchema,
        response: { 200: statsSchema },
      },
      config: { rateLimit: readLimit },
    },
    async (request) => statistics.get(request.viewer, request.params.username, request.query),
  );
};
