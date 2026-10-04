'use client';

import { changeEmailBodySchema } from '@rewatch/contracts';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { formDataObject, useApiForm } from '@/lib/forms';

export function ChangeEmailForm() {
  const { pending, fieldErrors, formError, submit } = useApiForm();
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    await submit(changeEmailBodySchema, formDataObject(form), async (input) => {
      await apiClient('/auth/email/change', { method: 'POST', body: input });
      setSentTo(input.newEmail);
      form.reset();
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {sentTo ? (
        <Notice tone="success">
          We sent a confirmation link to <strong className="font-medium">{sentTo}</strong>. Your
          email changes once you open it.
        </Notice>
      ) : null}
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="New email"
        name="newEmail"
        type="email"
        autoComplete="email"
        required
        error={fieldErrors.newEmail}
      />
      <Field
        label="Current password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        error={fieldErrors.password}
      />
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? 'Sending…' : 'Change email'}
        </Button>
      </div>
    </form>
  );
}
