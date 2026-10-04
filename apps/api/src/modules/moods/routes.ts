import {
  mediaIdParamsSchema,
  moodListQuerySchema,
  moodListSchema,
  moodPageQuerySchema,
  moodPageSchema,
  moodParamsSchema,
  workMoodParamsSchema,
  workMoodsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['moods'];
/** Reads are open to visitors; a mood page is one ranked query over the mood's works. */
const readLimit = { max: 120, timeWindow: 60_000 };
/** Tagging is a public contribution: kinder limits. */
const voteLimit = { max: 60, timeWindow: 60_000 };

export const moodsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { moods } = app.services;

  app.get(
    '/moods',
    {
      schema: {
        tags,
        summary: 'The moods, with how many works are in each (of a kind of work, or all)',
        querystring: moodListQuerySchema,
        response: { 200: moodListSchema },
      },
      config: { rateLimit: readLimit },
    },
    async (request) => moods.list(request.query.kind),
  );

  app.get(
    '/moods/:slug',
    {
      schema: {
        tags,
        summary:
          'The works of a mood, the best fit first. Signed in, what you have watched, rated, queued or hidden is left out unless `seen=show`',
        params: moodParamsSchema,
        querystring: moodPageQuerySchema,
        response: { 200: moodPageSchema },
      },
      config: { rateLimit: readLimit },
    },
    async (request) => moods.page(request.viewer, request.params.slug, request.query),
  );

  app.get(
    '/media/:id/moods',
    {
      schema: {
        tags,
        summary: 'What a film, series or album feels like, and whether you may say so',
        params: mediaIdParamsSchema,
        response: { 200: workMoodsSchema },
      },
      config: { rateLimit: readLimit },
    },
    async (request) => moods.forWork(request.viewer, request.params.id),
  );

  app.put(
    '/media/:id/moods/:slug',
    {
      schema: {
        tags,
        summary:
          'Say a work feels like a mood. Only people who rated, liked or finished it, at most five moods each; saying it twice is saying it once',
        params: workMoodParamsSchema,
        response: { 200: workMoodsSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: voteLimit },
    },
    async (request) => moods.vote(viewerOf(request), request.params.id, request.params.slug),
  );

  app.delete(
    '/media/:id/moods/:slug',
    {
      schema: {
        tags,
        summary: 'Take back your mood tag on a work',
        params: workMoodParamsSchema,
        response: { 200: workMoodsSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: voteLimit },
    },
    async (request) => moods.unvote(viewerOf(request), request.params.id, request.params.slug),
  );
};
