import {
  followRequestPageSchema,
  followResultSchema,
  pageQuerySchema,
  settingsSchema,
  settingsUpdateBodySchema,
  userIdParamsSchema,
  usernameParamsSchema,
  userPageSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['social'];
const noContent = { 204: z.null().describe('No content') };
/** Follow/block/mute churn per client IP. */
const graphLimit = { max: 120, timeWindow: 15 * 60_000 };

export const socialRoutes: FastifyPluginAsyncZod = async (app) => {
  const { social } = app.services;

  app.get(
    '/me/settings',
    {
      schema: {
        tags,
        summary: 'Privacy settings and preferences',
        response: { 200: settingsSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => social.getSettings(viewerOf(request).userId),
  );

  app.patch(
    '/me/settings',
    {
      schema: {
        tags,
        summary: 'Change privacy settings (turning off follow approval accepts pending requests)',
        body: settingsUpdateBodySchema,
        response: { 200: settingsSchema },
      },
      preHandler: requireAuth({ write: true }),
    },
    async (request) => social.updateSettings(viewerOf(request), request.body),
  );

  app.post(
    '/users/:username/follow',
    {
      schema: {
        tags,
        summary: 'Follow (or request to follow a private account)',
        params: usernameParamsSchema,
        response: { 200: followResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: graphLimit },
    },
    async (request) => social.follow(viewerOf(request), request.params.username),
  );

  app.delete(
    '/users/:username/follow',
    {
      schema: {
        tags,
        summary: 'Unfollow, or withdraw a request',
        params: usernameParamsSchema,
        response: noContent,
      },
      preHandler: requireAuth(),
      config: { rateLimit: graphLimit },
    },
    async (request, reply) => {
      await social.unfollow(viewerOf(request), request.params.username);
      return reply.status(204).send(null);
    },
  );

  for (const direction of ['followers', 'following'] as const) {
    app.get(
      `/users/:username/${direction}`,
      {
        schema: {
          tags,
          summary:
            direction === 'followers'
              ? 'Followers (newest first)'
              : 'Accounts followed (newest first)',
          params: usernameParamsSchema,
          querystring: pageQuerySchema,
          response: { 200: userPageSchema },
        },
      },
      async (request) =>
        social[direction](request.viewer?.userId ?? null, request.params.username, request.query),
    );
  }

  app.get(
    '/me/follow-requests',
    {
      schema: {
        tags,
        summary: 'Pending requests to follow you',
        querystring: pageQuerySchema,
        response: { 200: followRequestPageSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => social.followRequests(viewerOf(request), request.query),
  );

  app.post(
    '/me/follow-requests/:userId',
    {
      schema: {
        tags,
        summary: 'Approve a follow request',
        params: userIdParamsSchema,
        response: noContent,
      },
      preHandler: requireAuth({ write: true }),
    },
    async (request, reply) => {
      await social.approveRequest(viewerOf(request), request.params.userId);
      return reply.status(204).send(null);
    },
  );

  app.delete(
    '/me/follow-requests/:userId',
    {
      schema: {
        tags,
        summary: 'Decline a follow request',
        params: userIdParamsSchema,
        response: noContent,
      },
      preHandler: requireAuth(),
    },
    async (request, reply) => {
      await social.denyRequest(viewerOf(request), request.params.userId);
      return reply.status(204).send(null);
    },
  );

  // Blocking and muting are protective: allowed even while suspended.
  const actions = [
    ['block', social.block, social.unblock, 'Block (removes follows both ways)', 'Unblock'],
    ['mute', social.mute, social.unmute, 'Mute (hide from your feeds)', 'Unmute'],
  ] as const;
  for (const [path, add, remove, addSummary, removeSummary] of actions) {
    app.post(
      `/users/:username/${path}`,
      {
        schema: { tags, summary: addSummary, params: usernameParamsSchema, response: noContent },
        preHandler: requireAuth(),
        config: { rateLimit: graphLimit },
      },
      async (request, reply) => {
        await add(viewerOf(request), request.params.username);
        return reply.status(204).send(null);
      },
    );
    app.delete(
      `/users/:username/${path}`,
      {
        schema: { tags, summary: removeSummary, params: usernameParamsSchema, response: noContent },
        preHandler: requireAuth(),
        config: { rateLimit: graphLimit },
      },
      async (request, reply) => {
        await remove(viewerOf(request), request.params.username);
        return reply.status(204).send(null);
      },
    );
  }

  for (const [path, table] of [
    ['blocks', 'blocks'],
    ['mutes', 'mutes'],
  ] as const) {
    app.get(
      `/me/${path}`,
      {
        schema: {
          tags,
          summary: path === 'blocks' ? 'Accounts you blocked' : 'Accounts you muted',
          querystring: pageQuerySchema,
          response: { 200: userPageSchema },
        },
        preHandler: requireAuth(),
      },
      async (request) => social.blockedOrMuted(viewerOf(request), table, request.query),
    );
  }
};
