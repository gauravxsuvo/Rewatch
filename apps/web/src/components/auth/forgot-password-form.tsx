'use client';

import { forgotPasswordBodySchema } from '@rewatch/contracts';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { formDataObject, useApiForm } from '@/lib/forms';

export function ForgotPasswordForm() {
  const { pending, fieldErrors, formError, submit } = useApiForm();
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit(forgotPasswordBodySchema, formDataObject(event.currentTarget), async (input) => {
      await apiClient('/auth/password/forgot', { method: 'POST', body: input });
      setSentTo(input.email);
    });
  }

  if (sentTo) {
    return (
      <Notice>
        If an account uses <strong className="font-medium">{sentTo}</strong>, a reset link is on its
        way. It works once and expires in an hour, so check your spam folder if it doesn&rsquo;t
        arrive.
      </Notice>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        autoFocus
        error={fieldErrors.email}
      />
      <Button type="submit" size="lg" disabled={pending} className="mt-2">
        {pending ? 'Sending…' : 'Send reset link'}
      </Button>
    </form>
  );
}
