import {
  tasteMatchSchema,
  tastePeopleQuerySchema,
  tastePeopleSchema,
  tasteProfileSchema,
  usernameParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['taste'];
/** A profile is stored rows, cheap to read; this is per client IP. */
const readLimit = { max: 120, timeWindow: 60_000 };
/** A match or a list is worked out when asked for (several queries): kinder limits. */
const workLimit = { max: 60, timeWindow: 60_000 };

export const tasteRoutes: FastifyPluginAsyncZod = async (app) => {
  const { taste } = app.services;

  app.get(
    '/users/:username/taste',
    {
      schema: {
        tags,
        summary:
          "A person's Taste DNA: what they watch and listen to, its genres, formats, decades and the people behind it, weighted by how much it marks them. Needs their diary and ratings to be open to you (404 otherwise)",
        params: usernameParamsSchema,
        response: { 200: tasteProfileSchema },
      },
      config: { rateLimit: readLimit },
    },
    async (request) => taste.profile(request.viewer, request.params.username),
  );

  app.get(
    '/taste/match/:username',
    {
      schema: {
        tags,
        summary:
          "How well your taste matches another person's (0–100), with the reasons: what you both love, where you rate far apart, what you both lean towards. Needs their diary and ratings to be open to you (404 otherwise)",
        params: usernameParamsSchema,
        response: { 200: tasteMatchSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: workLimit },
    },
    async (request) => taste.match(viewerOf(request), request.params.username),
  );

  app.get(
    '/me/taste/people',
    {
      schema: {
        tags,
        summary:
          'People whose taste is closest to yours, best first: only people whose diary and ratings are open to you, not blocked, muted or already followed',
        querystring: tastePeopleQuerySchema,
        response: { 200: tastePeopleSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: workLimit },
    },
    async (request) => taste.peopleLikeYou(viewerOf(request), request.query.limit),
  );
};
