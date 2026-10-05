import { z } from 'zod';

/**
 * Shared rules for user-written text. Control characters (except newlines in
 * multi-line fields) and bidi overrides are never stored.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
export const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/;

/**
 * Text that may be cleared. An empty string becomes `null`, and `null` is accepted back as "empty",
 * so a form that sends what the schema produced (rather than what was typed) is still understood.
 */
export const clearable = <T extends z.ZodType<string | null, string>>(clean: T) =>
  z
    .string()
    .nullable()
    .transform((value) => value ?? '')
    .pipe(clean);

/** One trimmed line; an empty string becomes `null` (clears the field). */
export const singleLine = (max: number) =>
  clearable(
    z
      .string()
      .trim()
      .max(max, `At most ${max} characters`)
      .refine((value) => !CONTROL.test(value) && !/[\r\n]/.test(value), 'Invalid characters')
      .transform((value) => (value === '' ? null : value)),
  );

/** One trimmed line that must not be empty (a title), rather than "clear the field". */
export const requiredSingleLine = (max: number, empty = 'Required') =>
  z
    .string()
    .trim()
    .min(1, empty)
    .max(max, `At most ${max} characters`)
    .refine((value) => !CONTROL.test(value) && !/[\r\n]/.test(value), 'Invalid characters');

/** Trimmed text with line breaks; an empty string becomes `null`. */
export const multiLine = (max: number) =>
  clearable(
    z
      .string()
      .trim()
      .max(max, `At most ${max} characters`)
      .refine((value) => !CONTROL.test(value), 'Invalid characters')
      .transform((value) =>
        value === '' ? null : value.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n'),
      ),
  );

/** Like `multiLine`, but empty text is an error rather than "clear the field". */
export const requiredMultiLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'Write something')
    .max(max, `At most ${max} characters`)
    .refine((value) => !CONTROL.test(value), 'Invalid characters')
    .transform((value) => value.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n'));
