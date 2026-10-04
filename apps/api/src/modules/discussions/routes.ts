import {
  discussionCreateBodySchema,
  discussionGetQuerySchema,
  discussionParamsSchema,
  discussionSchema,
  discussionSummaryPageSchema,
  discussionUpdateBodySchema,
  hubDiscussionsQuerySchema,
  mediaIdParamsSchema,
  personSlugParamsSchema,
  subjectDiscussionsQuerySchema,
  voteResultSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requestContext, requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['discussions'];
const writeLimit = { max: 60, timeWindow: 15 * 60_000 };
const voteLimit = { max: 600, timeWindow: 15 * 60_000 };

export const discussionRoutes: FastifyPluginAsyncZod = async (app) => {
  const { discussions } = app.services;

  app.get(
    '/discussions',
    {
      schema: {
        tags,
        summary:
          'The community page: discussions about any work or person the viewer may see, by recent activity, newest or most voted, optionally narrowed to films, series, albums or people',
        querystring: hubDiscussionsQuerySchema,
        response: { 200: discussionSummaryPageSchema },
      },
    },
    async (request) => discussions.hub(request.viewer, request.query),
  );

  app.get(
    '/media/:id/discussions',
    {
      schema: {
        tags,
        summary:
          "A work's discussions (pinned ones first on the first page, then in the order asked)",
        params: mediaIdParamsSchema,
        querystring: subjectDiscussionsQuerySchema,
        response: { 200: discussionSummaryPageSchema },
      },
    },
    async (request) => discussions.forMedia(request.viewer, request.params.id, request.query),
  );

  app.get(
    '/people/:slug/discussions',
    {
      schema: {
        tags,
        summary:
          "A person's discussions (pinned ones first on the first page, then in the order asked)",
        params: personSlugParamsSchema,
        querystring: subjectDiscussionsQuerySchema,
        response: { 200: discussionSummaryPageSchema },
      },
    },
    async (request) => discussions.forPerson(request.viewer, request.params.slug, request.query),
  );

  app.post(
    '/discussions',
    {
      schema: {
        tags,
        summary:
          'Start a discussion about a work (mediaId) or a person (personId). Ten an hour per person',
        body: discussionCreateBodySchema,
        response: { 201: discussionSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      const discussion = await discussions.create(viewerOf(request), request.body);
      return reply.status(201).send(discussion);
    },
  );

  app.get(
    '/discussions/:id',
    {
      schema: {
        tags,
        summary:
          'A discussion. The text is withheld (body null, shielded true) from a viewer who has not got through what it spoils, unless reveal=true',
        params: discussionParamsSchema,
        querystring: discussionGetQuerySchema,
        response: { 200: discussionSchema },
      },
    },
    async (request) => discussions.get(request.viewer, request.params.id, request.query.reveal),
  );

  app.patch(
    '/discussions/:id',
    {
      schema: {
        tags,
        summary: 'Edit your discussion (not once moderators acted on it)',
        params: discussionParamsSchema,
        body: discussionUpdateBodySchema,
        response: { 200: discussionSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request) => discussions.update(viewerOf(request), request.params.id, request.body),
  );

  app.delete(
    '/discussions/:id',
    {
      schema: {
        tags,
        summary: 'Delete your discussion; its replies go with it',
        params: discussionParamsSchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      await discussions.remove(viewerOf(request), request.params.id);
      return reply.status(204).send(null);
    },
  );

  app.put(
    '/discussions/:id/vote',
    {
      schema: {
        tags,
        summary: 'Vote for a discussion (idempotent; not your own)',
        params: discussionParamsSchema,
        response: { 200: voteResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: voteLimit },
    },
    async (request) => discussions.vote(viewerOf(request), request.params.id),
  );

  app.delete(
    '/discussions/:id/vote',
    {
      schema: {
        tags,
        summary: 'Take your vote back (idempotent)',
        params: discussionParamsSchema,
        response: { 200: voteResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: voteLimit },
    },
    async (request) => discussions.unvote(viewerOf(request), request.params.id),
  );

  app.put(
    '/discussions/:id/lock',
    {
      schema: {
        tags,
        summary: 'Close a discussion to new replies (its author, or a moderator). Idempotent',
        params: discussionParamsSchema,
        response: { 200: discussionSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request) =>
      discussions.setLocked(viewerOf(request), request.params.id, true, requestContext(request)),
  );

  app.delete(
    '/discussions/:id/lock',
    {
      schema: {
        tags,
        summary:
          'Open a discussion to replies again (its author, or a moderator; 403 locked_by_staff when moderators closed it). Idempotent',
        params: discussionParamsSchema,
        response: { 200: discussionSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request) =>
      discussions.setLocked(viewerOf(request), request.params.id, false, requestContext(request)),
  );

  app.put(
    '/discussions/:id/pin',
    {
      schema: {
        tags,
        summary:
          'Pin a discussion to the top of its work or person (moderators; three at most, 409 pin_limit). Idempotent',
        params: discussionParamsSchema,
        response: { 200: discussionSchema },
      },
      preHandler: requireAuth({ write: true, role: 'moderator' }),
      config: { rateLimit: writeLimit },
    },
    async (request) =>
      discussions.setPinned(viewerOf(request), request.params.id, true, requestContext(request)),
  );

  app.delete(
    '/discussions/:id/pin',
    {
      schema: {
        tags,
        summary: 'Unpin a discussion (moderators). Idempotent',
        params: discussionParamsSchema,
        response: { 200: discussionSchema },
      },
      preHandler: requireAuth({ write: true, role: 'moderator' }),
      config: { rateLimit: writeLimit },
    },
    async (request) =>
      discussions.setPinned(viewerOf(request), request.params.id, false, requestContext(request)),
  );
};
