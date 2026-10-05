import { ErrorCode } from '@rewatch/contracts';
import { useState } from 'react';
import type { z } from 'zod';
import { ApiError } from './api/errors';

export type FieldErrors = Record<string, string>;

/** `body.newPassword` → `newPassword`; keeps the first message per field. */
export function toFieldErrors(fields: Array<{ path: string; message: string }>): FieldErrors {
  const result: FieldErrors = {};
  for (const { path, message } of fields) {
    const key = path.replace(/^(body|query|params)\./, '');
    result[key] ??= message;
  }
  return result;
}

export function formDataObject(form: HTMLFormElement): Record<string, string> {
  const data: Record<string, string> = {};
  for (const [key, value] of new FormData(form)) {
    if (typeof value === 'string') data[key] = value;
  }
  return data;
}

/**
 * Submission state for forms that call the API: pending flag, per-field errors
 * (from client-side schema checks or the API's `details.fields`) and a
 * form-level error. Client checks are a convenience; the API decides.
 */
export function useApiForm() {
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function submit<S extends z.ZodType>(
    schema: S,
    values: unknown,
    action: (input: z.output<S>) => Promise<void>,
  ): Promise<boolean> {
    setFormError(null);
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      setFieldErrors(
        toFieldErrors(
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        ),
      );
      return false;
    }
    setFieldErrors({});
    setPending(true);
    try {
      await action(parsed.data);
      return true;
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = toFieldErrors(error.fieldErrors);
        if (Object.keys(fields).length > 0) setFieldErrors(fields);
        else setFormError(describeError(error));
      } else {
        setFormError('Something went wrong. Please try again.');
      }
      return false;
    } finally {
      setPending(false);
    }
  }

  return { pending, fieldErrors, formError, setFormError, submit };
}

export function describeError(error: ApiError): string {
  if (error.is(ErrorCode.CsrfRejected)) {
    // The page was opened from an address the API does not trust (usually plain http://).
    return 'We could not confirm this came from Rewatch. Open the site at https://rewatch.cc and try again.';
  }
  if (error.status === 429) {
    const retry = Number(error.details?.retryAfterSeconds);
    if (Number.isFinite(retry) && retry > 0) {
      const wait = retry >= 90 ? `${Math.ceil(retry / 60)} minutes` : `${retry} seconds`;
      return `${error.message} (try again in ${wait})`;
    }
  }
  if (error.status >= 500 || error.status === 0) {
    return error.status === 0
      ? error.message
      : 'Something went wrong on our side. Please try again.';
  }
  return error.message;
}
