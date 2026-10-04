import {
  catalogImportBodySchema,
  catalogImportResponseSchema,
  catalogLookupQuerySchema,
  catalogLookupSchema,
  catalogRequestBodySchema,
  catalogRequestParamsSchema,
  catalogRequestSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requestContext, requireAuth, viewerOf } from '../../plugins/auth';

export const catalogAdminRoutes: FastifyPluginAsyncZod = async (app) => {
  const { catalogImport } = app.services;

  app.post(
    '/admin/catalog/import',
    {
      schema: {
        tags: ['admin'],
        summary: 'Queue an import of a work from a metadata provider (moderators)',
        body: catalogImportBodySchema,
        response: { 202: catalogImportResponseSchema },
      },
      preHandler: requireAuth({ role: 'moderator', write: true }),
      config: { rateLimit: { max: 60, timeWindow: 60_000 } },
    },
    async (request, reply) => {
      await catalogImport.requestImport(viewerOf(request), request.body, requestContext(request));
      return reply.status(202).send({ queued: true });
    },
  );
};

/**
 * Adding works that are not in the catalog yet (import on miss, ADR-045). These spend
 * other people's quota (TMDB, AniList, MusicBrainz), so they need an account, an allowance
 * per person (in the service) and a limit per address (here).
 */
export const catalogRoutes: FastifyPluginAsyncZod = async (app) => {
  const { catalogImport } = app.services;
  const tags = ['catalog'];

  app.get(
    '/catalog/lookup',
    {
      schema: {
        tags,
        summary: 'What the other sources (TMDB, AniList, MusicBrainz) have under a name',
        querystring: catalogLookupQuerySchema,
        response: { 200: catalogLookupSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: { max: 30, timeWindow: 60_000 } },
    },
    async (request) => catalogImport.lookup(request.query),
  );

  app.post(
    '/catalog/requests',
    {
      schema: {
        tags,
        summary:
          'Ask for a work found at another source to be added (202), or get its address (200)',
        body: catalogRequestBodySchema,
        response: { 200: catalogRequestSchema, 202: catalogRequestSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: { max: 30, timeWindow: 60_000 } },
    },
    async (request, reply) => {
      const { request: result, accepted } = await catalogImport.request(
        viewerOf(request),
        request.body,
      );
      return reply.status(accepted ? 202 : 200).send(result);
    },
  );

  app.get(
    '/catalog/requests/:id',
    {
      schema: {
        tags,
        summary:
          'Where your request to add a work stands: queued, ready (with its address) or failed',
        params: catalogRequestParamsSchema,
        response: { 200: catalogRequestSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: { max: 120, timeWindow: 60_000 } },
    },
    async (request) => catalogImport.requestStatus(viewerOf(request), request.params.id),
  );
};
