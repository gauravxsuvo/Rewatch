import { importProgressSchema, importStartBodySchema, importStateSchema } from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['imports'];
/** A big history is a few thousand films with their reviews: more than the usual request. */
const IMPORT_BODY_LIMIT = 8 * 1024 * 1024;

export const importsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { imports } = app.services;

  app.post(
    '/me/imports',
    {
      schema: {
        tags,
        summary:
          'Start importing a history (a Letterboxd export): films are matched, the missing ones added, and your ratings, diary, likes, watchlist and reviews applied in the background',
        body: importStartBodySchema,
        response: { 202: importProgressSchema },
      },
      preHandler: requireAuth({ write: true }),
      bodyLimit: IMPORT_BODY_LIMIT,
      config: { rateLimit: { max: 10, timeWindow: 3_600_000 } },
    },
    async (request, reply) =>
      reply.status(202).send(await imports.start(viewerOf(request), request.body)),
  );

  app.get(
    '/me/imports/latest',
    {
      schema: {
        tags,
        summary: 'Where your latest import stands, and the films it could not import',
        response: { 200: importStateSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: { max: 240, timeWindow: 60_000 } },
    },
    async (request) => imports.latest(viewerOf(request)),
  );

  app.post(
    '/me/imports/:id/cancel',
    {
      schema: {
        tags,
        summary: 'Stop an import that is queued or running; what was done stays done',
        params: z.object({ id: z.uuid() }),
        response: { 200: importStateSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: { max: 30, timeWindow: 60_000 } },
    },
    async (request) => imports.cancel(viewerOf(request), request.params.id),
  );
};
