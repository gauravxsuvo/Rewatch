import {
  catalogQuerySchema,
  creditGroupsSchema,
  genreListQuerySchema,
  genreListSchema,
  languageListSchema,
  mediaBySlugParamsSchema,
  mediaBySlugQuerySchema,
  mediaDetailSchema,
  mediaIdParamsSchema,
  mediaPageSchema,
  pageQuerySchema,
  relatedMediaSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

const tags = ['catalog'];

/** Public catalog reads. Media are never private, so no guard is needed. */
export const mediaRoutes: FastifyPluginAsyncZod = async (app) => {
  const { media } = app.services;

  app.get(
    '/media',
    {
      schema: {
        tags,
        summary:
          'Browse works (newest, popular or top rated; by kind, genre or decade) or search titles with `q`',
        querystring: pageQuerySchema.extend(catalogQuerySchema.shape),
        response: { 200: mediaPageSchema },
      },
    },
    async (request) => {
      const { limit, cursor, ...filter } = request.query;
      return media.catalog(filter, { limit, cursor });
    },
  );

  app.get(
    '/genres',
    {
      schema: {
        tags,
        summary: 'Genres and formats (anime, documentary…) to browse by',
        querystring: genreListQuerySchema,
        response: { 200: genreListSchema },
      },
    },
    async (request) => media.genres(request.query.kind),
  );

  app.get(
    '/languages',
    {
      schema: {
        tags,
        summary: 'The original languages works in the catalog have, the most common first',
        querystring: genreListQuerySchema,
        response: { 200: languageListSchema },
      },
    },
    async (request) => media.languages(request.query.kind),
  );

  app.get(
    '/media/by-slug/:kind/:slug',
    {
      schema: {
        tags,
        summary: 'A work by kind and slug; `season`/`episode` address children of a series',
        params: mediaBySlugParamsSchema,
        querystring: mediaBySlugQuerySchema,
        response: { 200: mediaDetailSchema },
      },
    },
    async (request) => media.getBySlug(request.params.kind, request.params.slug, request.query),
  );

  app.get(
    '/media/:id',
    {
      schema: {
        tags,
        summary: 'Any media item by id',
        params: mediaIdParamsSchema,
        response: { 200: mediaDetailSchema },
      },
    },
    async (request) => media.getById(request.params.id),
  );

  app.get(
    '/media/:id/children',
    {
      schema: {
        tags,
        summary: 'Seasons of a series, episodes of a season, tracks of an album',
        params: mediaIdParamsSchema,
        querystring: pageQuerySchema,
        response: { 200: mediaPageSchema },
      },
    },
    async (request) => media.children(request.params.id, request.query),
  );

  app.get(
    '/media/:id/credits',
    {
      schema: {
        tags,
        summary: 'Credits grouped by role',
        params: mediaIdParamsSchema,
        response: { 200: creditGroupsSchema },
      },
    },
    async (request) => media.credits(request.params.id),
  );

  app.get(
    '/media/:id/related',
    {
      schema: {
        tags,
        summary: 'Related works (sequels, soundtracks, adaptations…)',
        params: mediaIdParamsSchema,
        response: { 200: relatedMediaSchema },
      },
    },
    async (request) => media.related(request.params.id),
  );
};
