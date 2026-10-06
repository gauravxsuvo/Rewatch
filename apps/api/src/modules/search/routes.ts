import {
  listSearchPageSchema,
  mediaSearchPageSchema,
  memberSearchPageSchema,
  personSearchPageSchema,
  reviewSearchPageSchema,
  searchPageQuerySchema,
  searchQuerySchema,
  searchResultSchema,
  searchTypeParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { notFound } from '../../lib/errors';

const tags = ['search'];
/** Open to anonymous visitors; a typeahead sends a request per pause, so the allowance is generous. */
const searchLimit = { max: 240, timeWindow: 60_000 };

export const searchRoutes: FastifyPluginAsyncZod = async (app) => {
  const { search } = app.services;

  app.get(
    '/search',
    {
      schema: {
        tags,
        summary:
          'Search works, songs, artists, cast and crew, members, lists and reviews: the best few of each',
        querystring: searchQuerySchema,
        response: { 200: searchResultSchema },
      },
      config: { rateLimit: searchLimit },
    },
    async (request) => search.all(request.viewer, request.query),
  );

  app.get(
    '/search/:type',
    {
      schema: {
        tags,
        summary: 'One kind of search result, paged (a window into the best hundred)',
        params: searchTypeParamsSchema,
        querystring: searchPageQuerySchema,
        response: {
          200: mediaSearchPageSchema
            .or(personSearchPageSchema)
            .or(memberSearchPageSchema)
            .or(listSearchPageSchema)
            .or(reviewSearchPageSchema),
        },
      },
      config: { rateLimit: searchLimit },
    },
    async (request) => {
      const { q, kind, limit, cursor, language, rated, explicit } = request.query;
      const page = { limit, cursor };
      const facts = { language, rated, explicit };
      switch (request.params.type) {
        case 'works':
          return search.works(request.viewer, q, page, kind, facts);
        case 'songs':
          return search.songs(request.viewer, q, page, facts);
        case 'artists':
          return search.artists(request.viewer, q, page);
        case 'people':
          return search.people(request.viewer, q, page);
        case 'members':
          return search.members(request.viewer, q, page);
        case 'lists':
          return search.lists(request.viewer, q, page);
        case 'reviews':
          return search.reviews(request.viewer, q, page);
        default:
          throw notFound('No such search');
      }
    },
  );
};
