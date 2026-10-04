import {
  accountDeletionSchema,
  meSchema,
  passwordConfirmationBodySchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { clearSessionCookie, requestContext, requireAuth, viewerOf } from '../../plugins/auth';

const sensitiveLimit = { max: 10, timeWindow: 15 * 60_000 };

export const usersRoutes: FastifyPluginAsyncZod = async (app) => {
  const { users } = app.services;
  const sessionConfig = app.config.session;

  app.get(
    '/me',
    {
      schema: { tags: ['account'], summary: 'The signed-in account', response: { 200: meSchema } },
      preHandler: requireAuth(),
    },
    async (request) => users.getMe(viewerOf(request)),
  );

  app.post(
    '/me/deactivate',
    {
      schema: {
        tags: ['account'],
        summary: 'Deactivate the account (signing in again reactivates it)',
        body: passwordConfirmationBodySchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth(),
      config: { rateLimit: sensitiveLimit },
    },
    async (request, reply) => {
      await users.deactivate(viewerOf(request), request.body.password, requestContext(request));
      clearSessionCookie(reply, sessionConfig);
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/me/delete',
    {
      schema: {
        tags: ['account'],
        summary: 'Schedule permanent deletion (30-day grace period; signing in cancels it)',
        body: passwordConfirmationBodySchema,
        response: { 202: accountDeletionSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: sensitiveLimit },
    },
    async (request, reply) => {
      const { purgeAfter } = await users.requestDeletion(
        viewerOf(request),
        request.body.password,
        requestContext(request),
      );
      clearSessionCookie(reply, sessionConfig);
      return reply.status(202).send({ purgeAfter: purgeAfter.toISOString() });
    },
  );
};
