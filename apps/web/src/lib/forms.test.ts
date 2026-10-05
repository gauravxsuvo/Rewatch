import { describe, expect, it } from 'vitest';
import { ApiError } from './api/errors';
import { describeError, toFieldErrors } from './forms';

describe('toFieldErrors', () => {
  it('strips the request-part prefix and keeps the first message per field', () => {
    expect(
      toFieldErrors([
        { path: 'body.username', message: 'Taken' },
        { path: 'body.username', message: 'Second' },
        { path: 'query.cursor', message: 'Bad cursor' },
        { path: 'password', message: 'Too short' },
      ]),
    ).toEqual({ username: 'Taken', cursor: 'Bad cursor', password: 'Too short' });
  });
});

describe('describeError', () => {
  it('adds a human wait time to rate-limit errors', () => {
    expect(
      describeError(new ApiError(429, 'rate_limited', 'Slow down', { retryAfterSeconds: 30 })),
    ).toBe('Slow down (try again in 30 seconds)');
    expect(
      describeError(new ApiError(429, 'rate_limited', 'Slow down', { retryAfterSeconds: 600 })),
    ).toBe('Slow down (try again in 10 minutes)');
  });

  it('explains a refused origin instead of repeating the API wording', () => {
    expect(describeError(new ApiError(403, 'csrf_rejected', 'Request origin not allowed'))).toBe(
      'We could not confirm this came from Rewatch. Open the site at https://rewatch.cc and try again.',
    );
  });

  it('hides server error details', () => {
    expect(describeError(new ApiError(500, 'internal_error', 'stack trace here'))).toBe(
      'Something went wrong on our side. Please try again.',
    );
  });

  it('passes client errors through', () => {
    expect(describeError(new ApiError(401, 'invalid_credentials', 'Incorrect password'))).toBe(
      'Incorrect password',
    );
  });
});
