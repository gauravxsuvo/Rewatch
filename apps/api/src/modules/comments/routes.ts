import {
  commentCreateBodySchema,
  commentPageSchema,
  commentParamsSchema,
  commentSchema,
  commentUpdateBodySchema,
  discussionCommentsQuerySchema,
  discussionParamsSchema,
  likeResultSchema,
  listParamsSchema,
  pageQuerySchema,
  reviewParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['comments'];
const writeLimit = { max: 120, timeWindow: 15 * 60_000 };
const likeLimit = { max: 600, timeWindow: 15 * 60_000 };

export const commentRoutes: FastifyPluginAsyncZod = async (app) => {
  const { comments } = app.services;

  app.get(
    '/reviews/:id/comments',
    {
      schema: {
        tags,
        summary: 'Top-level comments of a review, oldest first (replies: /comments/:id/replies)',
        params: reviewParamsSchema,
        querystring: pageQuerySchema,
        response: { 200: commentPageSchema },
      },
    },
    async (request) =>
      comments.list(request.viewer, { kind: 'review', id: request.params.id }, request.query),
  );

  app.post(
    '/reviews/:id/comments',
    {
      schema: {
        tags,
        summary: 'Comment on a review, or reply to one of its top-level comments',
        params: reviewParamsSchema,
        body: commentCreateBodySchema,
        response: { 201: commentSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      const comment = await comments.create(
        viewerOf(request),
        { kind: 'review', id: request.params.id },
        request.body,
      );
      return reply.status(201).send(comment);
    },
  );

  app.get(
    '/lists/:id/comments',
    {
      schema: {
        tags,
        summary: 'Top-level comments of a list, oldest first (replies: /comments/:id/replies)',
        params: listParamsSchema,
        querystring: pageQuerySchema,
        response: { 200: commentPageSchema },
      },
    },
    async (request) =>
      comments.list(request.viewer, { kind: 'list', id: request.params.id }, request.query),
  );

  app.post(
    '/lists/:id/comments',
    {
      schema: {
        tags,
        summary: 'Comment on a list, or reply to one of its top-level comments',
        params: listParamsSchema,
        body: commentCreateBodySchema,
        response: { 201: commentSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      const comment = await comments.create(
        viewerOf(request),
        { kind: 'list', id: request.params.id },
        request.body,
      );
      return reply.status(201).send(comment);
    },
  );

  app.get(
    '/discussions/:id/comments',
    {
      schema: {
        tags,
        summary:
          "Top-level replies of a discussion, oldest first (replies to them: /comments/:id/replies). Empty while the viewer is behind the discussion's spoiler shield, unless reveal=true",
        params: discussionParamsSchema,
        querystring: discussionCommentsQuerySchema,
        response: { 200: commentPageSchema },
      },
    },
    async (request) =>
      comments.list(request.viewer, { kind: 'discussion', id: request.params.id }, request.query),
  );

  app.post(
    '/discussions/:id/comments',
    {
      schema: {
        tags,
        summary:
          'Reply to a discussion, or to one of its top-level replies. 409 discussion_locked when it is closed',
        params: discussionParamsSchema,
        body: commentCreateBodySchema,
        response: { 201: commentSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      const comment = await comments.create(
        viewerOf(request),
        { kind: 'discussion', id: request.params.id },
        request.body,
      );
      return reply.status(201).send(comment);
    },
  );

  app.get(
    '/comments/:id/replies',
    {
      schema: {
        tags,
        summary: 'Replies under a top-level comment, oldest first',
        params: commentParamsSchema,
        querystring: discussionCommentsQuerySchema,
        response: { 200: commentPageSchema },
      },
    },
    async (request) => comments.replies(request.viewer, request.params.id, request.query),
  );

  app.patch(
    '/comments/:id',
    {
      schema: {
        tags,
        summary: 'Edit your comment',
        params: commentParamsSchema,
        body: commentUpdateBodySchema,
        response: { 200: commentSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request) => comments.update(viewerOf(request), request.params.id, request.body.body),
  );

  app.delete(
    '/comments/:id',
    {
      schema: {
        tags,
        summary:
          "Delete a comment (yours, or any under your own review or list; the author of a discussion cannot delete other people's replies)",
        params: commentParamsSchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      await comments.remove(viewerOf(request), request.params.id);
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/comments/:id/like',
    {
      schema: {
        tags,
        summary: 'Like a comment (idempotent; not your own)',
        params: commentParamsSchema,
        response: { 200: likeResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => comments.like(viewerOf(request), request.params.id),
  );

  app.delete(
    '/comments/:id/like',
    {
      schema: {
        tags,
        summary: 'Remove your like (idempotent)',
        params: commentParamsSchema,
        response: { 200: likeResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => comments.unlike(viewerOf(request), request.params.id),
  );
};
