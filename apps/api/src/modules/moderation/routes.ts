import {
  adminContentPageSchema,
  adminContentQuerySchema,
  adminOverviewSchema,
  adminUserDetailSchema,
  adminUserPageSchema,
  adminUserParamsSchema,
  adminUsersQuerySchema,
  auditPageSchema,
  auditQuerySchema,
  caseDetailSchema,
  caseParamsSchema,
  moderationActionBodySchema,
  moderationActionPageSchema,
  moderationActionResultSchema,
  moderationActionsQuerySchema,
  myModerationSchema,
  reportCasePageSchema,
  reportCasesQuerySchema,
  reportCreateBodySchema,
  reportResultSchema,
} from '@rewatch/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requestContext, requireAuth, viewerOf } from '../../plugins/auth';

const tags = ['moderation'];
const adminTags = ['admin'];

export const moderationRoutes: FastifyPluginAsyncZod = async (app) => {
  const { moderation } = app.services;

  // ── Everyone signed in ─────────────────────────────────────────────────────

  app.post(
    '/reports',
    {
      schema: {
        tags,
        summary:
          'Report a review, comment, list or profile you can open (not your own). Reporting the same thing again while your report is open changes nothing. 20 an hour per person',
        body: reportCreateBodySchema,
        response: { 200: reportResultSchema, 201: reportResultSchema },
      },
      preHandler: requireAuth({ write: true }),
      config: { rateLimit: { max: 60, timeWindow: 15 * 60_000 } },
    },
    async (request, reply) => {
      const { created } = await moderation.report(viewerOf(request), request.body);
      return reply.status(created ? 201 : 200).send({ reported: true });
    },
  );

  app.get(
    '/me/moderation',
    {
      schema: {
        tags,
        summary:
          'Where you stand: what you were told when your account was suspended, while it lasts',
        response: { 200: myModerationSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => moderation.mine(viewerOf(request)),
  );

  // ── Moderators ─────────────────────────────────────────────────────────────

  const staff = requireAuth({ role: 'moderator' });

  app.get(
    '/admin/overview',
    {
      schema: {
        tags: adminTags,
        summary:
          'Open cases, how long the oldest has waited, recent decisions, hidden content, suspended and banned accounts (moderators)',
        response: { 200: adminOverviewSchema },
      },
      preHandler: staff,
    },
    async () => moderation.overview(),
  );

  app.get(
    '/admin/cases',
    {
      schema: {
        tags: adminTags,
        summary:
          'The queue: things with open reports, one entry each however many people reported, oldest first or most reported first (moderators)',
        querystring: reportCasesQuerySchema,
        response: { 200: reportCasePageSchema },
      },
      preHandler: staff,
    },
    async (request) => moderation.cases(request.query),
  );

  app.get(
    '/admin/cases/:entityType/:entityId',
    {
      schema: {
        tags: adminTags,
        summary:
          'One thing as it is now, every report about it (with the snapshot each reporter saw) and what moderators did about it (moderators)',
        params: caseParamsSchema,
        response: { 200: caseDetailSchema },
      },
      preHandler: staff,
    },
    async (request) => moderation.caseDetail(request.params.entityType, request.params.entityId),
  );

  app.post(
    '/admin/actions',
    {
      schema: {
        tags: adminTags,
        summary:
          'Decide: hide, remove or restore a review, comment or list; warn, suspend, unsuspend, ban (admins), unban (admins) or scrub a person; or dismiss a case. Closes the thing’s open reports, tells the person, and is logged and audited',
        body: moderationActionBodySchema,
        response: { 200: moderationActionResultSchema },
      },
      preHandler: requireAuth({ role: 'moderator', write: true }),
      config: { rateLimit: { max: 120, timeWindow: 60_000 } },
    },
    async (request) => moderation.act(viewerOf(request), request.body, requestContext(request)),
  );

  app.get(
    '/admin/actions',
    {
      schema: {
        tags: adminTags,
        summary:
          'The decision log, newest first, optionally for one thing, person or moderator (moderators)',
        querystring: moderationActionsQuerySchema,
        response: { 200: moderationActionPageSchema },
      },
      preHandler: staff,
    },
    async (request) => moderation.actions(request.query),
  );

  app.get(
    '/admin/content',
    {
      schema: {
        tags: adminTags,
        summary:
          'Reviews, comments and lists that are hidden or removed, most recently decided first (moderators)',
        querystring: adminContentQuerySchema,
        response: { 200: adminContentPageSchema },
      },
      preHandler: staff,
    },
    async (request) => moderation.content(request.query),
  );

  app.get(
    '/admin/users',
    {
      schema: {
        tags: adminTags,
        summary: 'Find people by username or display name, or by status or role (moderators)',
        querystring: adminUsersQuerySchema,
        response: { 200: adminUserPageSchema },
      },
      preHandler: staff,
    },
    async (request) => moderation.users(request.query),
  );

  app.get(
    '/admin/users/:id',
    {
      schema: {
        tags: adminTags,
        summary:
          'A person with their record: status, counts, reports against and by them, recent decisions. Only admins see the email address (moderators)',
        params: adminUserParamsSchema,
        response: { 200: adminUserDetailSchema },
      },
      preHandler: staff,
    },
    async (request) => moderation.userDetail(viewerOf(request), request.params.id),
  );

  // ── Admins ─────────────────────────────────────────────────────────────────

  app.get(
    '/admin/audit',
    {
      schema: {
        tags: adminTags,
        summary:
          'The raw audit trail (sign-ins, account events, every decision), newest first (admins)',
        querystring: auditQuerySchema,
        response: { 200: auditPageSchema },
      },
      preHandler: requireAuth({ role: 'admin' }),
    },
    async (request) => moderation.audit(request.query),
  );
};
