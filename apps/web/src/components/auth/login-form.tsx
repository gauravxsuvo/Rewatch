'use client';

import { loginBodySchema, type AuthResponse } from '@rewatch/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { formDataObject, useApiForm } from '@/lib/forms';

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const { pending, fieldErrors, formError, submit } = useApiForm();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit(loginBodySchema, formDataObject(event.currentTarget), async (input) => {
      const result = await apiClient<AuthResponse>('/auth/login', { method: 'POST', body: input });
      // A reactivated account lands on its settings, which explain what happened.
      router.replace(result.notice ? `/settings/account?notice=${result.notice}` : next);
      router.refresh();
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Username or email"
        name="identifier"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
        autoFocus
        error={fieldErrors.identifier}
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        error={fieldErrors.password}
        aside={
          <Link href="/forgot-password" className="text-sm text-muted hover:text-fg">
            Forgot password?
          </Link>
        }
      />
      <Button type="submit" size="lg" disabled={pending} className="mt-2">
        {pending ? 'Signing in…' : 'Log in'}
      </Button>
    </form>
  );
}
