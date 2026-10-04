import {
  authResponseSchema,
  changeEmailBodySchema,
  changePasswordBodySchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  resetPasswordBodySchema,
  revokeAllSessionsBodySchema,
  sessionListSchema,
  signupBodySchema,
  tokenBodySchema,
  type AuthResponse,
  type ClientKind,
} from '@rewatch/contracts';
import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  clearSessionCookie,
  requestContext,
  requireAuth,
  setSessionCookie,
  viewerOf,
} from '../../plugins/auth';
import type { AuthResult } from './service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Per-IP limits on top of the global bucket (account-level throttling is separate). */
const limits = {
  signup: { max: 10, timeWindow: HOUR },
  login: { max: 10, timeWindow: MINUTE },
  emailLink: { max: 5, timeWindow: 15 * MINUTE },
  tokenUse: { max: 20, timeWindow: 15 * MINUTE },
  sensitive: { max: 10, timeWindow: 15 * MINUTE },
} as const;

const noContent = { 204: z.null().describe('No content') };
const accepted = { 202: z.null().describe('Accepted') };

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  const { auth } = app.services;
  const sessionConfig = app.config.session;

  /** Web clients get an HttpOnly cookie; native clients get the bearer token in the body. */
  function respond(reply: FastifyReply, result: AuthResult, client: ClientKind): AuthResponse {
    const notice = result.notice ? { notice: result.notice } : {};
    if (client === 'native') {
      return {
        user: result.user,
        token: result.session.token,
        expiresAt: result.session.expiresAt.toISOString(),
        ...notice,
      };
    }
    setSessionCookie(reply, sessionConfig, result.session);
    return { user: result.user, ...notice };
  }

  app.post(
    '/auth/signup',
    {
      schema: {
        tags: ['auth'],
        summary: 'Create an account and sign in',
        body: signupBodySchema,
        response: { 201: authResponseSchema },
      },
      config: { rateLimit: limits.signup },
    },
    async (request, reply) => {
      const result = await auth.signup(request.body, requestContext(request));
      return reply.status(201).send(respond(reply, result, request.body.client));
    },
  );

  app.post(
    '/auth/login',
    {
      schema: {
        tags: ['auth'],
        summary: 'Sign in with username or email',
        body: loginBodySchema,
        response: { 200: authResponseSchema },
      },
      config: { rateLimit: limits.login },
    },
    async (request, reply) => {
      const result = await auth.login(request.body, requestContext(request));
      return respond(reply, result, request.body.client);
    },
  );

  app.post(
    '/auth/logout',
    {
      schema: { tags: ['auth'], summary: 'Sign out of this session', response: noContent },
      preHandler: requireAuth(),
    },
    async (request, reply) => {
      await auth.logout(viewerOf(request), requestContext(request));
      clearSessionCookie(reply, sessionConfig);
      return reply.status(204).send(null);
    },
  );

  app.get(
    '/auth/sessions',
    {
      schema: {
        tags: ['auth'],
        summary: 'List active sessions',
        response: { 200: sessionListSchema },
      },
      preHandler: requireAuth(),
    },
    async (request) => ({ items: await auth.listSessions(viewerOf(request)) }),
  );

  app.delete(
    '/auth/sessions/:id',
    {
      schema: {
        tags: ['auth'],
        summary: 'Revoke one session',
        params: z.object({ id: z.uuid() }),
        response: noContent,
      },
      preHandler: requireAuth(),
    },
    async (request, reply) => {
      const { wasCurrent } = await auth.revokeSession(
        viewerOf(request),
        request.params.id,
        requestContext(request),
      );
      if (wasCurrent) clearSessionCookie(reply, sessionConfig);
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/auth/sessions/revoke-all',
    {
      schema: {
        tags: ['auth'],
        summary: 'Sign out everywhere (optionally keeping this session)',
        body: revokeAllSessionsBodySchema.optional(),
        response: { 200: z.object({ revoked: z.number().int() }) },
      },
      preHandler: requireAuth(),
    },
    async (request, reply) => {
      const includeCurrent = request.body?.includeCurrent ?? false;
      const result = await auth.revokeAllSessions(
        viewerOf(request),
        includeCurrent,
        requestContext(request),
      );
      if (includeCurrent) clearSessionCookie(reply, sessionConfig);
      return result;
    },
  );

  app.post(
    '/auth/verify-email',
    {
      schema: {
        tags: ['auth'],
        summary: 'Confirm an email address with an emailed token',
        body: tokenBodySchema,
        response: noContent,
      },
      config: { rateLimit: limits.tokenUse },
    },
    async (request, reply) => {
      await auth.verifyEmail(request.body.token);
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/auth/verify-email/resend',
    {
      schema: { tags: ['auth'], summary: 'Send a new verification email', response: accepted },
      preHandler: requireAuth(),
      config: { rateLimit: limits.emailLink },
    },
    async (request, reply) => {
      await auth.resendVerification(viewerOf(request));
      return reply.status(202).send(null);
    },
  );

  app.post(
    '/auth/password/forgot',
    {
      schema: {
        tags: ['auth'],
        summary: 'Email a password reset link (always 202, whether or not the account exists)',
        body: forgotPasswordBodySchema,
        response: accepted,
      },
      config: { rateLimit: limits.emailLink },
    },
    async (request, reply) => {
      await auth.forgotPassword(request.body.email, requestContext(request));
      return reply.status(202).send(null);
    },
  );

  app.post(
    '/auth/password/reset',
    {
      schema: {
        tags: ['auth'],
        summary: 'Set a new password with a reset token (signs out every session)',
        body: resetPasswordBodySchema,
        response: noContent,
      },
      config: { rateLimit: limits.tokenUse },
    },
    async (request, reply) => {
      await auth.resetPassword(request.body.token, request.body.password, requestContext(request));
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/auth/password/change',
    {
      schema: {
        tags: ['auth'],
        summary: 'Change password (signs out other sessions)',
        body: changePasswordBodySchema,
        response: noContent,
      },
      preHandler: requireAuth(),
      config: { rateLimit: limits.sensitive },
    },
    async (request, reply) => {
      await auth.changePassword(viewerOf(request), request.body, requestContext(request));
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/auth/email/change',
    {
      schema: {
        tags: ['auth'],
        summary: 'Request an email change (confirmation is sent to the new address)',
        body: changeEmailBodySchema,
        response: accepted,
      },
      preHandler: requireAuth(),
      config: { rateLimit: limits.sensitive },
    },
    async (request, reply) => {
      await auth.requestEmailChange(viewerOf(request), request.body, requestContext(request));
      return reply.status(202).send(null);
    },
  );

  app.post(
    '/auth/email/confirm',
    {
      schema: {
        tags: ['auth'],
        summary: 'Confirm an email change with an emailed token',
        body: tokenBodySchema,
        response: noContent,
      },
      config: { rateLimit: limits.tokenUse },
    },
    async (request, reply) => {
      await auth.confirmEmailChange(request.body.token);
      return reply.status(204).send(null);
    },
  );
};
