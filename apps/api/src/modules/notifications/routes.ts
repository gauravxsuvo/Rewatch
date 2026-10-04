import {
  notificationPageSchema,
  notificationPreferencesSchema,
  notificationPreferencesUpdateSchema,
  notificationsQuerySchema,
  notificationsReadBodySchema,
  unreadCountSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['notifications'];
/** The badge polls about once a minute per open tab. */
const pollLimit = { max: 300, timeWindow: 15 * 60_000 };
const writeLimit = { max: 300, timeWindow: 15 * 60_000 };

export const notificationRoutes: FastifyPluginAsyncZod = async (app) => {
  const { notifications } = app.services;

  app.get(
    '/notifications',
    {
      schema: {
        tags,
        summary:
          'Your notifications, newest first (grouped ones fold in new people while unread; anything blocked, muted or no longer there is left out)',
        querystring: notificationsQuerySchema,
        response: { 200: notificationPageSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => notifications.page(viewerOf(request), request.query),
  );

  app.get(
    '/notifications/unread-count',
    {
      schema: {
        tags,
        summary: 'How many unread notifications you have, up to 99 (what the badge shows)',
        response: { 200: unreadCountSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: pollLimit },
    },
    async (request) => notifications.unreadCount(viewerOf(request)),
  );

  app.post(
    '/notifications/read',
    {
      schema: {
        tags,
        summary:
          "Mark notifications read: by id, or all of them (optionally only those up to the newest one you have shown). Idempotent; other people's ids are ignored. Returns the new unread count",
        body: notificationsReadBodySchema,
        response: { 200: unreadCountSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: writeLimit },
    },
    async (request) => notifications.markRead(viewerOf(request), request.body),
  );

  app.get(
    '/me/notification-preferences',
    {
      schema: {
        tags,
        summary: 'What you hear about: one switch per type (all on until you change them)',
        response: { 200: notificationPreferencesSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => notifications.preferences(viewerOf(request)),
  );

  app.patch(
    '/me/notification-preferences',
    {
      schema: {
        tags,
        summary:
          'Turn types on or off; types you leave out keep their setting. Turning one off stops new ones; it does not remove those you already have',
        body: notificationPreferencesUpdateSchema,
        response: { 200: notificationPreferencesSchema },
      },
      preHandler: requireAuth(),
      config: { rateLimit: writeLimit },
    },
    async (request) => notifications.updatePreferences(viewerOf(request), request.body),
  );
};
