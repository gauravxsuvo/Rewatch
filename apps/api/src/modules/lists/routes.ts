import {
  likeResultSchema,
  listCreateBodySchema,
  listItemAddBodySchema,
  listItemPageSchema,
  listItemParamsSchema,
  listItemResultSchema,
  listItemUpdateBodySchema,
  listMediaParamsSchema,
  listPageSchema,
  listParamsSchema,
  listSchema,
  listUpdateBodySchema,
  mediaListsQuerySchema,
  myListPageSchema,
  myListsQuerySchema,
  pageQuerySchema,
  saveResultSchema,
  userListParamsSchema,
  userListsQuerySchema,
  usernameParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['lists'];
const writeLimit = { max: 60, timeWindow: 15 * 60_000 };
/** Building a list is many small requests (add, reorder, note). */
const itemLimit = { max: 600, timeWindow: 15 * 60_000 };
const likeLimit = { max: 600, timeWindow: 15 * 60_000 };

export const listRoutes: FastifyPluginAsyncZod = async (app) => {
  const { lists } = app.services;

  app.get(
    '/users/:username/lists',
    {
      schema: {
        tags,
        summary:
          "A user's lists, newest or most liked first (yours: all; others': the public ones)",
        params: usernameParamsSchema,
        querystring: userListsQuerySchema,
        response: { 200: listPageSchema },
      },
    },
    async (request) => {
      const { sort, limit, cursor } = request.query;
      return lists.forUser(request.viewer, request.params.username, { sort, limit, cursor });
    },
  );

  app.get(
    '/users/:username/lists/:slug',
    {
      schema: {
        tags,
        summary: 'One list by its owner and slug (404 if you may not open it)',
        params: userListParamsSchema,
        response: { 200: listSchema },
      },
    },
    async (request) =>
      lists.getBySlug(request.viewer, request.params.username, request.params.slug),
  );

  app.get(
    '/media/:mediaId/lists',
    {
      schema: {
        tags,
        summary: 'Public lists that contain a work ("lists containing this")',
        params: listMediaParamsSchema,
        querystring: mediaListsQuerySchema,
        response: { 200: listPageSchema },
      },
    },
    async (request) => {
      const { sort, limit, cursor } = request.query;
      return lists.forMedia(request.viewer, request.params.mediaId, { sort, limit, cursor });
    },
  );

  app.get(
    '/me/lists',
    {
      schema: {
        tags,
        summary: 'Your lists, latest change first; `mediaId` marks the item holding that work',
        querystring: myListsQuerySchema,
        response: { 200: myListPageSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => lists.mine(viewerOf(request), request.query),
  );

  app.get(
    '/me/saved-lists',
    {
      schema: {
        tags,
        summary: 'Lists you saved, newest save first',
        querystring: pageQuerySchema,
        response: { 200: listPageSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => lists.saved(viewerOf(request), request.query),
  );

  app.post(
    '/lists',
    {
      schema: {
        tags,
        summary: 'Create a list',
        body: listCreateBodySchema,
        response: { 201: listSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      const list = await lists.create(viewerOf(request), request.body);
      return reply.status(201).send(list);
    },
  );

  app.get(
    '/lists/:id',
    {
      schema: {
        tags,
        summary: 'One list (404 if you may not open it)',
        params: listParamsSchema,
        response: { 200: listSchema },
      },
    },
    async (request) => lists.get(request.viewer, request.params.id),
  );

  app.patch(
    '/lists/:id',
    {
      schema: {
        tags,
        summary: 'Edit your list; send `version` to refuse the edit if the list has changed',
        params: listParamsSchema,
        body: listUpdateBodySchema,
        response: { 200: listSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: itemLimit },
    },
    async (request) => lists.update(viewerOf(request), request.params.id, request.body),
  );

  app.delete(
    '/lists/:id',
    {
      schema: {
        tags,
        summary: 'Delete your list for good (items, likes, saves and comments go with it)',
        params: listParamsSchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: writeLimit },
    },
    async (request, reply) => {
      await lists.remove(viewerOf(request), request.params.id);
      return reply.status(204).send(null);
    },
  );

  app.get(
    '/lists/:id/items',
    {
      schema: {
        tags,
        summary: "A list's works and people in the owner's order",
        params: listParamsSchema,
        querystring: pageQuerySchema,
        response: { 200: listItemPageSchema },
      },
    },
    async (request) => lists.items(request.viewer, request.params.id, request.query),
  );

  app.post(
    '/lists/:id/items',
    {
      schema: {
        tags,
        summary: 'Add a work or a person (once each); it goes last unless a place is given',
        params: listParamsSchema,
        body: listItemAddBodySchema,
        response: { 201: listItemResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: itemLimit },
    },
    async (request, reply) => {
      const result = await lists.addItem(viewerOf(request), request.params.id, request.body);
      return reply.status(201).send(result);
    },
  );

  app.patch(
    '/lists/:id/items/:itemId',
    {
      schema: {
        tags,
        summary: 'Reorder (after / before / to) and/or edit the note',
        params: listItemParamsSchema,
        body: listItemUpdateBodySchema,
        response: { 200: listItemResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: itemLimit },
    },
    async (request) =>
      lists.updateItem(viewerOf(request), request.params.id, request.params.itemId, request.body),
  );

  app.delete(
    '/lists/:id/items/:itemId',
    {
      schema: {
        tags,
        summary: 'Remove an item (idempotent)',
        params: listItemParamsSchema,
        response: { 204: z.null().describe('No content') },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: itemLimit },
    },
    async (request, reply) => {
      await lists.removeItem(viewerOf(request), request.params.id, request.params.itemId);
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/lists/:id/like',
    {
      schema: {
        tags,
        summary: 'Like a list (idempotent; not your own)',
        params: listParamsSchema,
        response: { 200: likeResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => lists.like(viewerOf(request), request.params.id),
  );

  app.delete(
    '/lists/:id/like',
    {
      schema: {
        tags,
        summary: 'Remove your like (idempotent)',
        params: listParamsSchema,
        response: { 200: likeResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => lists.unlike(viewerOf(request), request.params.id),
  );

  app.post(
    '/lists/:id/save',
    {
      schema: {
        tags,
        summary: 'Save a list to find it again (idempotent; not your own)',
        params: listParamsSchema,
        response: { 200: saveResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => lists.save(viewerOf(request), request.params.id),
  );

  app.delete(
    '/lists/:id/save',
    {
      schema: {
        tags,
        summary: 'Remove a saved list (idempotent)',
        params: listParamsSchema,
        response: { 200: saveResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: likeLimit },
    },
    async (request) => lists.unsave(viewerOf(request), request.params.id),
  );
};
