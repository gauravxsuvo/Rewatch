'use client';

import { MINIMUM_AGE, signupBodySchema, type AuthResponse } from '@rewatch/contracts';
import Link from 'next/link';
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
    const form = event.currentTarget;
    const accepted = (form.elements.namedItem('acceptTerms') as HTMLInputElement).checked;
    await submit(
      signupBodySchema,
      { ...formDataObject(form), acceptTerms: accepted },
      async (input) => {
        await apiClient<AuthResponse>('/auth/signup', { method: 'POST', body: input });
        router.replace(next);
        router.refresh();
      },
    );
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
      <div className="flex flex-col gap-1.5">
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-muted">
          <input
            type="checkbox"
            name="acceptTerms"
            aria-invalid={fieldErrors.acceptTerms ? true : undefined}
            aria-describedby={fieldErrors.acceptTerms ? 'terms-error' : undefined}
            className="mt-1 size-4 shrink-0 accent-accent"
          />
          <span>
            I am at least {MINIMUM_AGE} years old and I agree to the{' '}
            <Link href="/terms" target="_blank" className="text-fg underline underline-offset-4">
              Terms
            </Link>{' '}
            and the{' '}
            <Link href="/privacy" target="_blank" className="text-fg underline underline-offset-4">
              Privacy Policy
            </Link>
            .
          </span>
        </label>
        {fieldErrors.acceptTerms ? (
          <p id="terms-error" className="text-sm text-danger">
            {fieldErrors.acceptTerms}
          </p>
        ) : null}
      </div>
      <Button type="submit" size="lg" disabled={pending} className="mt-2">
        {pending ? 'Creating your account…' : 'Create account'}
      </Button>
    </form>
  );
}
