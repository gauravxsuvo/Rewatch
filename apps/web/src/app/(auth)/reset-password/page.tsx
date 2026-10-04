import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';
import { ButtonLink } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';

export const metadata: Metadata = {
  title: 'Choose a new password',
  robots: { index: false },
  // The URL carries a secret token: never leak it via Referer.
  referrer: 'no-referrer',
};

export default async function ResetPasswordPage({ searchParams }: PageProps<'/reset-password'>) {
  const { token } = await searchParams;
  return (
    <AuthShell
      title="Choose a new password."
      description="You’ll be signed out everywhere, then you can log in with the new one."
    >
      {typeof token === 'string' && token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <div className="flex flex-col items-start gap-6">
          <Notice tone="danger">This link is incomplete. Open it again from your email.</Notice>
          <ButtonLink href="/forgot-password" variant="secondary">
            Request a new link
          </ButtonLink>
        </div>
      )}
    </AuthShell>
  );
}
