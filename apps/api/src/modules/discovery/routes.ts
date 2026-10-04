import { exploreParamsSchema, exploreQuerySchema, exploreSectionSchema } from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { unauthenticated } from '../../lib/errors';

/** Explore is open to visitors; only the shelf about the people you follow needs an account. */
export const discoveryRoutes: FastifyPluginAsyncZod = async (app) => {
  const { discovery } = app.services;

  app.get(
    '/explore/:section',
    {
      schema: {
        tags: ['discovery'],
        summary:
          'One shelf of Explore: trending, new, popular, acclaimed, gems, following, lists or reviews',
        params: exploreParamsSchema,
        querystring: exploreQuerySchema,
        response: { 200: exploreSectionSchema },
      },
      config: { rateLimit: { max: 120, timeWindow: 60_000 } },
    },
    async (request) => {
      const { section } = request.params;
      if (section === 'following' && !request.viewer) throw unauthenticated();
      return discovery.section(request.viewer, section, request.query);
    },
  );
};
