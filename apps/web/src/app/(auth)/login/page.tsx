import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthShell } from '@/components/auth/auth-shell';
import { LoginForm } from '@/components/auth/login-form';
import { safeNextPath } from '@/lib/redirect';
import { redirectIfSignedIn } from '@/lib/session';

export const metadata: Metadata = { title: 'Log in', robots: { index: false } };

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const next = safeNextPath((await searchParams).next);
  await redirectIfSignedIn(next);
  return (
    <AuthShell
      title="Welcome back."
      description="Log in to pick up where you left off."
      footer={
        <>
          New to Rewatch?{' '}
          <Link
            href={next === '/' ? '/signup' : `/signup?next=${encodeURIComponent(next)}`}
            className="font-medium text-fg underline-offset-4 hover:underline"
          >
            Create an account
          </Link>
        </>
      }
    >
      <LoginForm next={next} />
    </AuthShell>
  );
}
