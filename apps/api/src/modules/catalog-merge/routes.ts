import {
  mergeBodySchema,
  mergeEntityParamsSchema,
  mergeLogPageSchema,
  mergeLogQuerySchema,
  mergePairSchema,
  mergePreviewSchema,
  mergeResultSchema,
  mergeSimilarQuerySchema,
  mergeSimilarSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requestContext, requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['admin'];
const moderator = { role: 'moderator' } as const;

/** The catalog merge tool (ADR-048): moderators only; the merge itself is a write. */
export const catalogMergeRoutes: FastifyPluginAsyncZod = async (app) => {
  const { catalogMerge } = app.services;

  app.get(
    '/admin/catalog/merges',
    {
      schema: {
        tags,
        summary: 'The merges done so far, newest first (moderators)',
        querystring: mergeLogQuerySchema,
        response: { 200: mergeLogPageSchema },
      },
      preHandler: requireAuth(moderator),
    },
    async (request) => catalogMerge.log(request.query),
  );

  app.get(
    '/admin/catalog/:entity/similar',
    {
      schema: {
        tags,
        summary: 'Works or people that look like this one (moderators)',
        params: mergeEntityParamsSchema,
        querystring: mergeSimilarQuerySchema,
        response: { 200: mergeSimilarSchema },
      },
      preHandler: requireAuth(moderator),
      config: { rateLimit: { max: 60, timeWindow: 60_000 } },
    },
    async (request) => catalogMerge.similar(request.params.entity, request.query.id),
  );

  app.get(
    '/admin/catalog/:entity/preview',
    {
      schema: {
        tags,
        summary: 'What merging one into the other would move, and where the two collide',
        params: mergeEntityParamsSchema,
        querystring: mergePairSchema,
        response: { 200: mergePreviewSchema },
      },
      preHandler: requireAuth(moderator),
      config: { rateLimit: { max: 60, timeWindow: 60_000 } },
    },
    async (request) =>
      catalogMerge.preview(request.params.entity, request.query.fromId, request.query.intoId),
  );

  app.post(
    '/admin/catalog/:entity/merge',
    {
      schema: {
        tags,
        summary: 'Merge a duplicate into the work or person that survives. There is no undo',
        params: mergeEntityParamsSchema,
        body: mergeBodySchema,
        response: { 200: mergeResultSchema },
      },
      preHandler: requireAuth({ ...moderator, write: true }),
      config: { rateLimit: { max: 20, timeWindow: 60_000 } },
    },
    async (request) =>
      catalogMerge.merge(
        viewerOf(request),
        request.params.entity,
        request.body,
        requestContext(request),
      ),
  );
};
