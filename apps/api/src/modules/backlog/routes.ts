import {
  backlogAddBodySchema,
  backlogItemSchema,
  backlogPageSchema,
  backlogQuerySchema,
  backlogUpdateBodySchema,
  trackedMediaParamsSchema,
  usernameParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['backlog'];
const writeLimit = { max: 300, timeWindow: 15 * 60_000 };

export const backlogRoutes: FastifyPluginAsyncZod = async (app) => {
  const { backlog } = app.services;

  app.get(
    '/users/:username/backlog',
    {
      schema: {
        tags,
        summary: "A user's backlog (honours their backlog privacy)",
        params: usernameParamsSchema,
        querystring: backlogQuerySchema,
        response: { 200: backlogPageSchema },
      },
    },
    async (request) => {
      const { limit, cursor, kind, sort } = request.query;
      return backlog.list(request.viewer, request.params.username, { limit, cursor, kind, sort });
    },
  );

  app.post(
    '/me/backlog',
    {
      schema: {
        tags,
        summary: 'Add a film, series, album or track to your backlog (idempotent)',
        body: backlogAddBodySchema,
        response: { 200: backlogItemSchema, 201: backlogItemSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      const { item, created } = await backlog.add(viewerOf(request), request.body);
      return reply.status(created ? 201 : 200).send(item);
    },
  );

  app.patch(
    '/me/backlog/:mediaId',
    {
      schema: {
        tags,
        summary: 'Reorder (after / before / to) and/or edit the note',
        params: trackedMediaParamsSchema,
        body: backlogUpdateBodySchema,
        response: { 200: backlogItemSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request) => backlog.move(viewerOf(request), request.params.mediaId, request.body),
  );

  app.delete(
    '/me/backlog/:mediaId',
    {
      schema: {
        tags,
        summary: 'Remove from your backlog (idempotent)',
        params: trackedMediaParamsSchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      await backlog.remove(viewerOf(request), request.params.mediaId);
      return reply.status(204).send(null);
    },
  );
};
