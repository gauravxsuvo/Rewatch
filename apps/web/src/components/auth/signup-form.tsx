'use client';

import { signupBodySchema, type AuthResponse } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { formDataObject, useApiForm } from '@/lib/forms';

export function SignupForm({ next }: { next: string }) {
  const router = useRouter();
  const { pending, fieldErrors, formError, submit } = useApiForm();
  const [username, setUsername] = useState('');

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit(signupBodySchema, formDataObject(event.currentTarget), async (input) => {
      await apiClient<AuthResponse>('/auth/signup', { method: 'POST', body: input });
      router.replace(next);
      router.refresh();
    });
  }

  const preview = username.trim().toLowerCase() || 'you';

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Username"
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={30}
        required
        autoFocus
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        error={fieldErrors.username}
        hint={
          <>
            Letters, numbers and underscores. Your profile: rewatch.cc/
            <span className="text-muted">@{preview}</span>
          </>
        }
      />
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        error={fieldErrors.email}
        hint="For sign-in recovery. Never shown publicly."
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={10}
        required
        error={fieldErrors.password}
        hint="At least 10 characters — a few unrelated words work well."
      />
      <Button type="submit" size="lg" disabled={pending} className="mt-2">
        {pending ? 'Creating your account…' : 'Create account'}
      </Button>
    </form>
  );
}
