import {
  pageQuerySchema,
  personCreditPageSchema,
  personCreditsQuerySchema,
  personDetailSchema,
  personPageSchema,
  personSearchQuerySchema,
  personSlugParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

const tags = ['catalog'];

export const peopleRoutes: FastifyPluginAsyncZod = async (app) => {
  const { people } = app.services;

  app.get(
    '/people',
    {
      schema: {
        tags,
        summary: 'Search people and artists by name (top results)',
        querystring: pageQuerySchema.pick({ limit: true }).extend(personSearchQuerySchema.shape),
        response: { 200: personPageSchema },
      },
    },
    async (request) => people.search(request.query.q, request.query.limit),
  );

  app.get(
    '/people/:slug',
    {
      schema: {
        tags,
        summary: 'A person, band or studio',
        params: personSlugParamsSchema,
        response: { 200: personDetailSchema },
      },
    },
    async (request) => people.getBySlug(request.params.slug),
  );

  app.get(
    '/people/:slug/credits',
    {
      schema: {
        tags,
        summary: 'Filmography / discography (newest first)',
        params: personSlugParamsSchema,
        querystring: pageQuerySchema.extend(personCreditsQuerySchema.shape),
        response: { 200: personCreditPageSchema },
      },
    },
    async (request) => {
      const { role, ...page } = request.query;
      return people.credits(request.params.slug, role, page);
    },
  );
};
