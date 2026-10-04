'use client';

import { changePasswordBodySchema } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { formDataObject, useApiForm } from '@/lib/forms';

const schema = changePasswordBodySchema
  .extend({ confirm: changePasswordBodySchema.shape.newPassword })
  .refine((value) => value.newPassword === value.confirm, {
    path: ['confirm'],
    message: "Passwords don't match",
  });

export function ChangePasswordForm() {
  const router = useRouter();
  const { pending, fieldErrors, formError, submit } = useApiForm();
  const [done, setDone] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setDone(false);
    await submit(schema, formDataObject(form), async ({ currentPassword, newPassword }) => {
      await apiClient('/auth/password/change', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setDone(true);
      form.reset();
      router.refresh(); // other sessions were signed out; refresh the list
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {done ? (
        <Notice tone="success">Password changed. Your other sessions were signed out.</Notice>
      ) : null}
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Current password"
        name="currentPassword"
        type="password"
        autoComplete="current-password"
        required
        error={fieldErrors.currentPassword}
      />
      <Field
        label="New password"
        name="newPassword"
        type="password"
        autoComplete="new-password"
        required
        error={fieldErrors.newPassword}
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
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? 'Saving…' : 'Change password'}
        </Button>
      </div>
    </form>
  );
}
