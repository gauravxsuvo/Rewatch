import { ErrorCode, errorEnvelopeSchema, type FieldError } from '@rewatch/contracts';

/** A failed API call, normalised from the API's error envelope (or a transport failure). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get fieldErrors(): FieldError[] {
    const fields = this.details?.fields;
    return Array.isArray(fields) ? (fields as FieldError[]) : [];
  }

  is(code: string): boolean {
    return this.code === code;
  }
}

/** Builds an `ApiError` from a non-2xx response body, tolerating non-envelope bodies. */
export function toApiError(status: number, body: unknown): ApiError {
  const parsed = errorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    const { code, message, details, requestId } = parsed.data.error;
    return new ApiError(status, code, message, details, requestId);
  }
  const fallbackCode =
    status === 404
      ? ErrorCode.NotFound
      : status === 429
        ? ErrorCode.RateLimited
        : status >= 500
          ? ErrorCode.InternalError
          : ErrorCode.BadRequest;
  return new ApiError(status, fallbackCode, `Request failed with status ${status}`);
}

export async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
