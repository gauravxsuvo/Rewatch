import { describe, expect, it } from 'vitest';
import { ApiError, toApiError } from './errors';

describe('toApiError', () => {
  it('reads the standard error envelope', () => {
    const error = toApiError(400, {
      error: {
        code: 'validation_failed',
        message: 'Request validation failed',
        details: { fields: [{ path: 'username', message: 'Too short' }] },
        requestId: 'req-12345678',
      },
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.code).toBe('validation_failed');
    expect(error.requestId).toBe('req-12345678');
    expect(error.fieldErrors).toEqual([{ path: 'username', message: 'Too short' }]);
  });

  it('falls back to a status-derived code for non-envelope bodies', () => {
    expect(toApiError(404, '<html>').code).toBe('not_found');
    expect(toApiError(429, undefined).code).toBe('rate_limited');
    expect(toApiError(502, { message: 'bad gateway' }).code).toBe('internal_error');
    expect(toApiError(400, null).code).toBe('bad_request');
  });

  it('returns no field errors when details are absent', () => {
    expect(toApiError(500, undefined).fieldErrors).toEqual([]);
  });
});
