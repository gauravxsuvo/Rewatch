import { ErrorCode, type ErrorEnvelope, type FieldError } from '@rewatch/contracts';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import {
  hasZodFastifySchemaValidationErrors,
  ResponseSerializationError,
} from 'fastify-type-provider-zod';
import { AppError, notFound } from '../lib/errors';

/** Maps Fastify's own client errors (content-type parsing, body limits) onto our codes. */
const FASTIFY_CLIENT_ERRORS: Record<string, { status: number; code: string }> = {
  FST_ERR_CTP_INVALID_MEDIA_TYPE: { status: 415, code: ErrorCode.UnsupportedMediaType },
  FST_ERR_CTP_BODY_TOO_LARGE: { status: 413, code: ErrorCode.PayloadTooLarge },
  FST_ERR_CTP_EMPTY_JSON_BODY: { status: 400, code: ErrorCode.BadRequest },
  FST_ERR_CTP_INVALID_JSON_BODY: { status: 400, code: ErrorCode.BadRequest },
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: { status: 400, code: ErrorCode.BadRequest },
};

/** `/tags/0/name` → `tags.0.name` */
function toFieldPath(instancePath: string): string {
  return instancePath.replace(/^\//, '').replaceAll('/', '.');
}

function send(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  body: Omit<ErrorEnvelope['error'], 'requestId'>,
) {
  const envelope: ErrorEnvelope = { error: { ...body, requestId: request.id } };
  return reply.status(status).type('application/json').send(envelope);
}

async function errorHandlerPlugin(app: FastifyInstance) {
  app.setErrorHandler((error: FastifyError | AppError | Error, request, reply) => {
    if (error instanceof AppError) {
      if (error.statusCode >= 500) request.log.error({ err: error }, error.message);
      const retryAfter = error.details?.retryAfterSeconds;
      if (typeof retryAfter === 'number' && !reply.hasHeader('retry-after')) {
        reply.header('retry-after', String(retryAfter));
      }
      return send(reply, request, error.statusCode, {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      });
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      const fields: FieldError[] = error.validation.map((issue) => ({
        path: [error.validationContext, toFieldPath(issue.instancePath)].filter(Boolean).join('.'),
        message: issue.message ?? 'Invalid value',
      }));
      return send(reply, request, 400, {
        code: ErrorCode.ValidationFailed,
        message: 'Request validation failed',
        details: { fields },
      });
    }

    if (error instanceof ResponseSerializationError) {
      // Our own response did not match its schema: a server bug, never leak details.
      request.log.error(
        { err: error, issues: error.cause.issues },
        'response serialization failed',
      );
      return send(reply, request, 500, {
        code: ErrorCode.InternalError,
        message: 'Internal server error',
      });
    }

    const fastifyError = error as FastifyError;
    const mapped = fastifyError.code ? FASTIFY_CLIENT_ERRORS[fastifyError.code] : undefined;
    if (mapped) {
      return send(reply, request, mapped.status, { code: mapped.code, message: error.message });
    }
    if (
      typeof fastifyError.statusCode === 'number' &&
      fastifyError.statusCode >= 400 &&
      fastifyError.statusCode < 500
    ) {
      request.log.warn({ err: error }, 'unmapped client error');
      return send(reply, request, fastifyError.statusCode, {
        code: ErrorCode.BadRequest,
        message: error.message,
      });
    }

    request.log.error({ err: error }, 'unhandled error');
    return send(reply, request, 500, {
      code: ErrorCode.InternalError,
      message: 'Internal server error',
    });
  });

  app.setNotFoundHandler(
    // Unknown routes count against the rate limit too: no free endpoint probing.
    { preHandler: app.rateLimit() },
    (request) => {
      throw notFound(`Route ${request.method} ${request.url.split('?')[0]} not found`);
    },
  );
}

export default fp(errorHandlerPlugin, { name: 'error-handler', dependencies: ['rate-limit'] });
