import {
  diaryCreateBodySchema,
  diaryCreatedSchema,
  diaryEntryParamsSchema,
  diaryEntrySchema,
  diaryPageSchema,
  diaryQuerySchema,
  diaryUpdateBodySchema,
  usernameParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['diary'];
const writeLimit = { max: 300, timeWindow: 15 * 60_000 };

export const diaryRoutes: FastifyPluginAsyncZod = async (app) => {
  const { diary } = app.services;

  app.post(
    '/me/diary',
    {
      schema: {
        tags,
        summary: 'Log a watch or listen (marks the work completed; rating and like are applied)',
        body: diaryCreateBodySchema,
        response: { 201: diaryCreatedSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      const created = await diary.create(viewerOf(request), request.body);
      return reply.status(201).send(created);
    },
  );

  app.get(
    '/users/:username/diary',
    {
      schema: {
        tags,
        summary: "A user's diary, newest first (honours their diary and ratings privacy)",
        params: usernameParamsSchema,
        querystring: diaryQuerySchema,
        response: { 200: diaryPageSchema },
      },
    },
    async (request) => {
      const { limit, cursor, kind, year } = request.query;
      return diary.list(request.viewer, request.params.username, { limit, cursor, kind, year });
    },
  );

  app.patch(
    '/me/diary/:id',
    {
      schema: {
        tags,
        summary: 'Edit an entry: date, rewatch flag, note, or its recorded rating and like',
        params: diaryEntryParamsSchema,
        body: diaryUpdateBodySchema,
        response: { 200: diaryEntrySchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request) => diary.update(viewerOf(request), request.params.id, request.body),
  );

  app.delete(
    '/me/diary/:id',
    {
      schema: {
        tags,
        summary: 'Delete an entry (the work stays marked as watched)',
        params: diaryEntryParamsSchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      await diary.remove(viewerOf(request), request.params.id);
      return reply.status(204).send(null);
    },
  );
};
