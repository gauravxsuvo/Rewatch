import {
  likeResultSchema,
  mediaReviewsQuerySchema,
  myReviewsQuerySchema,
  reviewCreateBodySchema,
  reviewGetQuerySchema,
  reviewMediaParamsSchema,
  reviewPageSchema,
  reviewParamsSchema,
  reviewSchema,
  reviewUpdateBodySchema,
  userReviewsQuerySchema,
  usernameParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['reviews'];
const writeLimit = { max: 60, timeWindow: 15 * 60_000 };
const likeLimit = { max: 600, timeWindow: 15 * 60_000 };

export const reviewRoutes: FastifyPluginAsyncZod = async (app) => {
  const { reviews } = app.services;

  app.get(
    '/media/:mediaId/reviews',
    {
      schema: {
        tags,
        summary: 'Reviews of a work: popular, recent, or from people you follow',
        params: reviewMediaParamsSchema,
        querystring: mediaReviewsQuerySchema,
        response: { 200: reviewPageSchema },
      },
    },
    async (request) => {
      const { sort, limit, cursor } = request.query;
      return reviews.forMedia(request.viewer, request.params.mediaId, { sort, limit, cursor });
    },
  );

  app.get(
    '/users/:username/reviews',
    {
      schema: {
        tags,
        summary: "A user's reviews, newest first (hidden profiles are 404)",
        params: usernameParamsSchema,
        querystring: userReviewsQuerySchema,
        response: { 200: reviewPageSchema },
      },
    },
    async (request) => {
      const { kind, limit, cursor } = request.query;
      return reviews.forUser(request.viewer, request.params.username, { kind, limit, cursor });
    },
  );

  app.get(
    '/me/reviews',
    {
      schema: {
        tags,
        summary: 'Your own review of a work (an empty list if you have not written one)',
        querystring: myReviewsQuerySchema,
        response: { 200: reviewPageSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => reviews.mine(viewerOf(request), request.query.mediaId),
  );

  app.post(
    '/reviews',
    {
      schema: {
        tags,
        summary: 'Write a review (one per work; take rating and viewing date from your tracking)',
        body: reviewCreateBodySchema,
        response: { 201: reviewSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      const review = await reviews.create(viewerOf(request), request.body);
      return reply.status(201).send(review);
    },
  );

  app.get(
    '/reviews/:id',
    {
      schema: {
        tags,
        summary:
          'A review. The text of a spoiler review is withheld until you have watched far enough, or ask with ?reveal=true',
        params: reviewParamsSchema,
        querystring: reviewGetQuerySchema,
        response: { 200: reviewSchema },
      },
    },
    async (request) =>
      request.query.reveal
        ? reviews.reveal(request.viewer, request.params.id)
        : reviews.get(request.viewer, request.params.id),
  );

  app.patch(
    '/reviews/:id',
    {
      schema: {
        tags,
        summary: 'Edit your review (saving also refreshes the rating shown to your current one)',
        params: reviewParamsSchema,
        body: reviewUpdateBodySchema,
        response: { 200: reviewSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request) => reviews.update(viewerOf(request), request.params.id, request.body),
  );

  app.delete(
    '/reviews/:id',
    {
      schema: {
        tags,
        summary: 'Delete your review (its text is erased and its comments become unreachable)',
        params: reviewParamsSchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      await reviews.remove(viewerOf(request), request.params.id);
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/reviews/:id/like',
    {
      schema: {
        tags,
        summary: 'Like a review (idempotent; not your own)',
        params: reviewParamsSchema,
        response: { 200: likeResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => reviews.like(viewerOf(request), request.params.id),
  );

  app.delete(
    '/reviews/:id/like',
    {
      schema: {
        tags,
        summary: 'Remove your like (idempotent)',
        params: reviewParamsSchema,
        response: { 200: likeResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => reviews.unlike(viewerOf(request), request.params.id),
  );
};
