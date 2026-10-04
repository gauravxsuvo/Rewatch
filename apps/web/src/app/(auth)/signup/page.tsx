import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthShell } from '@/components/auth/auth-shell';
import { SignupForm } from '@/components/auth/signup-form';
import { safeNextPath } from '@/lib/redirect';
import { redirectIfSignedIn } from '@/lib/session';

export const metadata: Metadata = { title: 'Create your account' };

export default async function SignupPage({ searchParams }: PageProps<'/signup'>) {
  const next = safeNextPath((await searchParams).next);
  await redirectIfSignedIn(next);
  return (
    <AuthShell
      eyebrow="Films · Series · Anime · Music"
      title={
        <>
          Start keeping your <em className="text-accent">taste.</em>
        </>
      }
      description="One account for everything you watch and listen to."
      footer={
        <>
          Already have an account?{' '}
          <Link
            href={next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`}
            className="font-medium text-fg underline-offset-4 hover:underline"
          >
            Log in
          </Link>
        </>
      }
    >
      <SignupForm next={next} />
    </AuthShell>
  );
}
