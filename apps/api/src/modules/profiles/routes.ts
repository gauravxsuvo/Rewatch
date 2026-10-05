import {
  favouriteCategoryParamsSchema,
  favouritesSchema,
  favouritesUpdateBodySchema,
  IMAGE_CONTENT_TYPES,
  IMAGE_MAX_BYTES,
  IMAGE_PURPOSES,
  imageUploadResponseSchema,
  profileSchema,
  profileUpdateBodySchema,
  usernameParamsSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { badRequest, notFound } from '../../lib/errors';
import { UPLOAD_CACHE_CONTROL } from '../../lib/storage';
import { requireAuth, viewerOf } from '../../plugins/auth';

const uploadLimit = { max: 20, timeWindow: 60 * 60_000 };

export const profilesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { profiles } = app.services;

  // Images are sent as the raw request body (`Content-Type: image/jpeg|png|webp`).
  // Unlike multipart/form-data, these types are not CORS-"simple": a cross-site
  // page cannot send them without a preflight. The type is re-checked from the bytes.
  app.addContentTypeParser(
    [...IMAGE_CONTENT_TYPES],
    { parseAs: 'buffer', bodyLimit: Math.max(...Object.values(IMAGE_MAX_BYTES)) },
    (_request, body, done) => done(null, body),
  );

  app.get(
    '/users/:username',
    {
      schema: {
        tags: ['profiles'],
        summary: 'A profile, as the viewer is allowed to see it',
        params: usernameParamsSchema,
        response: { 200: profileSchema },
      },
    },
    async (request) => profiles.getProfile(request.viewer, request.params.username),
  );

  app.patch(
    '/me/profile',
    {
      schema: {
        tags: ['profiles'],
        summary: 'Edit display name, bio, pronouns, location, website',
        body: profileUpdateBodySchema,
        response: { 200: profileSchema },
      },
      preHandler: requireAuth({ write: true }),
    },
    async (request) => profiles.updateProfile(viewerOf(request), request.body),
  );

  app.get(
    '/users/:username/favourites',
    {
      schema: {
        tags: ['profiles'],
        summary: 'Pinned favourites by category',
        params: usernameParamsSchema,
        response: { 200: favouritesSchema },
      },
    },
    async (request) => profiles.getFavourites(request.viewer, request.params.username),
  );

  app.put(
    '/me/favourites/:category',
    {
      schema: {
        tags: ['profiles'],
        summary: 'Replace the ordered favourites of a category (max 5)',
        params: favouriteCategoryParamsSchema,
        body: favouritesUpdateBodySchema,
        response: { 200: favouritesSchema },
      },
      preHandler: requireAuth({ write: true }),
    },
    async (request) =>
      profiles.setFavourites(viewerOf(request), request.params.category, request.body.items),
  );

  for (const purpose of IMAGE_PURPOSES) {
    app.put(
      `/me/${purpose}`,
      {
        schema: {
          tags: ['profiles'],
          summary: `Upload a new ${purpose} (raw JPEG/PNG/WebP body, ≤ ${IMAGE_MAX_BYTES[purpose] / (1024 * 1024)} MB; re-encoded)`,
          response: { 200: imageUploadResponseSchema },
        },
        bodyLimit: IMAGE_MAX_BYTES[purpose],
        preHandler: requireAuth({ write: true }),
        config: { rateLimit: uploadLimit },
      },
      async (request) => {
        if (!Buffer.isBuffer(request.body)) throw badRequest('Send the image as the request body');
        return profiles.setImage(viewerOf(request), purpose, request.body);
      },
    );

    app.delete(
      `/me/${purpose}`,
      {
        schema: {
          tags: ['profiles'],
          summary: `Remove the ${purpose}`,
          response: { 204: z.null().describe('No content') },
        },
        preHandler: requireAuth({ write: true }),
      },
      async (request, reply) => {
        await profiles.removeImage(viewerOf(request), purpose);
        return reply.status(204).send(null);
      },
    );
  }

  app.get(
    '/files/:folder/:name',
    {
      schema: {
        tags: ['profiles'],
        summary: 'An uploaded image (immutable; cached for a day)',
        params: z.object({
          folder: z.string().regex(/^[a-z]+$/),
          name: z.string().regex(/^[0-9a-f-]{36}\.webp$/),
        }),
      },
    },
    async (request, reply) => {
      const body = await profiles.readFile(`${request.params.folder}/${request.params.name}`);
      if (!body) throw notFound();
      return reply
        .header('content-type', 'image/webp')
        .header('cache-control', UPLOAD_CACHE_CONTROL)
        .header('content-disposition', 'inline')
        .send(body);
    },
  );
};
