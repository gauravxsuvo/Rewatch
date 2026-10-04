'use client';

import { resetPasswordBodySchema } from '@rewatch/contracts';
import { useState, type FormEvent } from 'react';
import { ButtonLink, Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { formDataObject, useApiForm } from '@/lib/forms';

const schema = resetPasswordBodySchema
  .extend({ confirm: resetPasswordBodySchema.shape.password })
  .refine((value) => value.password === value.confirm, {
    path: ['confirm'],
    message: "Passwords don't match",
  });

export function ResetPasswordForm({ token }: { token: string }) {
  const { pending, fieldErrors, formError, submit } = useApiForm();
  const [done, setDone] = useState(false);
  const [expired, setExpired] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = { ...formDataObject(event.currentTarget), token };
    await submit(schema, values, async ({ password }) => {
      try {
        await apiClient('/auth/password/reset', { method: 'POST', body: { token, password } });
        setDone(true);
      } catch (error) {
        if (error instanceof ApiError && error.is('invalid_token')) setExpired(true);
        else throw error;
      }
    });
  }

  if (done) {
    return (
      <div className="flex flex-col items-start gap-6">
        <Notice tone="success">
          Your password has been changed and every device has been signed out.
        </Notice>
        <ButtonLink href="/login" size="lg">
          Log in
        </ButtonLink>
      </div>
    );
  }

  if (expired) {
    return (
      <div className="flex flex-col items-start gap-6">
        <Notice tone="danger">This reset link is invalid or has expired.</Notice>
        <ButtonLink href="/forgot-password" variant="secondary">
          Request a new link
        </ButtonLink>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        autoFocus
        error={fieldErrors.password}
        hint="At least 10 characters — a few unrelated words work well."
      />
      <Field
        label="Confirm new password"
        name="confirm"
        type="password"
        autoComplete="new-password"
        required
        error={fieldErrors.confirm}
      />
      <Button type="submit" size="lg" disabled={pending} className="mt-2">
        {pending ? 'Saving…' : 'Set new password'}
      </Button>
    </form>
  );
}
