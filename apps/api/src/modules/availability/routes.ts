import {
  availabilityParamsSchema,
  availabilityQuerySchema,
  availabilitySchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

/** Open to everyone; a page asks once per view and the answer is cached, so the allowance is moderate. */
const availabilityLimit = { max: 120, timeWindow: 60_000 };

export const availabilityRoutes: FastifyPluginAsyncZod = async (app) => {
  const { availability } = app.services;

  app.get(
    '/media/:id/availability',
    {
      schema: {
        tags: ['catalog'],
        summary:
          'Where a film or series can be watched (by country) or an album or song heard; seasons and episodes answer for their series',
        params: availabilityParamsSchema,
        querystring: availabilityQuerySchema,
        response: { 200: availabilitySchema },
      },
      config: { rateLimit: availabilityLimit },
    },
    async (request) => availability.get(request.params.id, request.query.country),
  );
};
