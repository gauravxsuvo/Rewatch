import { ErrorCode, type FieldError } from '@rewatch/contracts';

/**
 * An error that is safe to expose to API clients. Anything that is not an
 * `AppError` is treated as unexpected: logged and returned as a generic 500.
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message = 'Bad request', details?: Record<string, unknown>) =>
  new AppError(400, ErrorCode.BadRequest, message, details);

export const validationFailed = (fields: FieldError[], message = 'Request validation failed') =>
  new AppError(400, ErrorCode.ValidationFailed, message, { fields });

export const unauthenticated = (message = 'Authentication required') =>
  new AppError(401, ErrorCode.Unauthenticated, message);

export const forbidden = (message = 'You do not have permission to do that') =>
  new AppError(403, ErrorCode.Forbidden, message);

export const notFound = (message = 'Not found') => new AppError(404, ErrorCode.NotFound, message);

export const conflict = (code: string = ErrorCode.Conflict, message = 'Conflict') =>
  new AppError(409, code, message);

/** A 409 tied to one input field, so forms can show it inline (`path` as in validation errors). */
export const fieldConflict = (code: string, path: string, message: string) =>
  new AppError(409, code, message, { fields: [{ path, message }] });

/** A single invalid input field detected by server-side rules. */
export const invalidField = (path: string, message: string) =>
  validationFailed([{ path, message }], message);

export const csrfRejected = () =>
  new AppError(403, ErrorCode.CsrfRejected, 'Request origin not allowed');

export const unsupportedMediaType = () =>
  new AppError(415, ErrorCode.UnsupportedMediaType, 'Unsupported Media Type');

export const rateLimited = (retryAfterSeconds: number, message = 'Too many requests, slow down') =>
  new AppError(429, ErrorCode.RateLimited, message, { retryAfterSeconds });

export const unavailable = (message = 'Service temporarily unavailable') =>
  new AppError(503, ErrorCode.Unavailable, message);
